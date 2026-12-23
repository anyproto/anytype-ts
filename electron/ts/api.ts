import { app, shell, BrowserWindow, Menu, Notification, ipcMain, session, clipboard } from 'electron';
import { is } from 'electron-util';
import fs from 'fs';
import path from 'path';
import keytar from 'keytar';
import { download } from 'electron-dl';
import { exec, execFile } from 'child_process';
import checkDiskSpace from 'check-disk-space';

import MenuManager from './menu';
import ConfigManager from './config';
import WindowManager from './window';
import WindowChrome from './windowChrome';
import UpdateManager from './update';
import Server from './server';
import Util from './util';
import { getSafeStorage } from './safeStorage';
import LinkApprovalManager from './linkApproval';
import { powerState, PowerSnapshot } from './lib/powerState';
import DownloadManager, { DownloadRequest } from './download';
import { aiConnect } from './lib/aiConnect';
import { aiLinkOf } from '../../src/ts/lib/aiConnect/deeplink';
import { AppWindow, TabView, TabData, CreateTabOptions, AppConfig, Bounds } from './types';

const KEYTAR_SERVICE = 'Anytype';

/**
 * Local-link pairing prompts. Main owns them because Event.Account.LinkApprovalRequest reaches every
 * session, so dedup cannot live in a renderer, and because the queue has to outlive any one window.
 * The approve RPC itself belongs to a renderer: main holds no middleware session.
 */
const LinkApproval = new LinkApprovalManager({
	open: payload => { WindowManager.createApprovalWindow(payload); },
	close: key => WindowManager.closeApprovalWindow(key),
	code: (key, challenge) => WindowManager.showApprovalCode(key, challenge),
	error: key => WindowManager.showApprovalError(key),
	spaces: (key, spaces) => WindowManager.updateApprovalSpaces(key, spaces),
	liveTargets: () => WindowManager.getAppWindowIds(),
	sendDecision: (id, payload) => WindowManager.sendToWindowTab(id, 'link-approval-decision', payload),
});

class Api {

	isPinChecked: boolean = false;
	hasPinSet: boolean = false;
	lastActivityTime: number = Date.now();
	notificationCallbacks: Map<string, Function> = new Map();
	shownNotificationIds: Set<string> = new Set();
	pinTimer: ReturnType<typeof setTimeout> | null = null;
	pinTimeValue: number = 0;

	// Commands that should only be processed from the active tab.
	// Each tab has its own gRPC session/stream, so events like PayloadBroadcast
	// and notifications arrive in every tab independently. Without this guard,
	// the active tab would receive duplicate IPC messages (once per tab).
	activeTabOnly: Set<string> = new Set([ 'payloadBroadcast', 'notification', 'setTabsDimmer' ]);

	getInitData (win: AppWindow, tabId: string): Record<string, any> {
		let route = win.route || '';

		win.route = '';

		// A cold AI link is never the tab's boot route: the tab restores its own route (a pinned one too) and the
		// link goes along as its catalog id, opened once the app is ready (A8)
		const link = aiLinkOf(route);

		if (link) {
			route = '';
		};

		// Try to get route from active tab data
		if (!route && tabId && win.views && (win.views.length > 0)) {
			const tab = win.views.find((it: TabView) => it.id == tabId);

			route = tab?.data?.route || '';
		};

		const tab = tabId ? (win.views || []).find((it: TabView) => it.id == tabId) : null;

		return {
			id: win.id,
			dataPath: Util.dataPath(),
			config: ConfigManager.config,
			isDark: Util.isDarkTheme(),
			isChild: win.isChild,
			route,
			aiLink: link ? link.app : null,
			spaceId: tab?.data?.spaceId || '',
			isPinChecked: this.isPinChecked,
			isPinned: tab?.data?.isPinned || false,
			languages: win.webContents.session.availableSpellCheckerLanguages,
			css: Util.getCss(),
			activeTabId: win.activeTabId,
			isSingleTab: WindowManager.isSingleTab(win),
		};
	};

	/**
	 * Latest power state, replayed by a renderer after a reload and after account init.
	 */
	getPowerState (win: AppWindow): PowerSnapshot {
		return powerState.getSnapshot();
	};

	/**
	 * A renderer delivered a power state to the middleware.
	 */
	powerStateDelivered (win: AppWindow, seq: number): void {
		powerState.ack(seq);
	};

	/**
	 * Resolves with the gRPC web proxy address once the middleware is up.
	 * Windows are created in parallel with server startup, so the renderer
	 * awaits this before initializing the dispatcher.
	 */
	getServerAddress (win: AppWindow): Promise<string> {
		return Server.whenReady();
	};

	logout (win: AppWindow): void {
		// Nothing recorded so far is replayed into the next account
		powerState.ackAll();
		aiConnect.accountStopped();
		WindowManager.sendToAllTabs('logout');
	};

	pinCheck (win?: AppWindow): void {
		WindowManager.sendToAllTabs('pin-check');
		WindowManager.list.forEach((w: AppWindow) => WindowManager.updateTabBarVisibility(w));
	};

	pinSet (win: AppWindow): void {
		WindowManager.sendToAllTabs('pin-set');
	};

	pinRemove (win: AppWindow): void {
		WindowManager.sendToAllTabs('pin-remove');
	};

	paste (win: AppWindow): void {
		if (!win || win.isDestroyed()) {
			return;
		};

		const view = Util.getActiveView(win);
		if (view && view.webContents && !view.webContents.isDestroyed()) {
			view.webContents.paste();
		};
	};

	setConfig (win: AppWindow, config: Partial<AppConfig>, callBack?: () => void): void {
		ConfigManager.set(config, () => {
			Util.send(win, 'config', ConfigManager.config);

			// Update tab bar visibility if alwaysShowTabs changed
			if ('alwaysShowTabs' in config) {
				WindowManager.updateTabBarVisibility(win);
			};

			callBack?.();
		});
	};

	setPinChecked (win: AppWindow, isPinChecked: boolean, pinTimeout: number, hasPinSet?: boolean): void {
		this.isPinChecked = isPinChecked;
		if (hasPinSet !== undefined) {
			this.hasPinSet = hasPinSet;
		};
		if (isPinChecked) {
			this.lastActivityTime = Date.now();
			if (pinTimeout) {
				this.startPinTimer(win, pinTimeout);
			};

			WindowManager.sendToAllTabs('pin-unlocked');
		} else {
			this.stopPinTimer();
		};

		// Update tab bar visibility for all windows when PIN state changes
		WindowManager.list.forEach((w: AppWindow) => WindowManager.updateTabBarVisibility(w));
	};

	setHasPinSet (win: AppWindow, hasPinSet: boolean): void {
		this.hasPinSet = hasPinSet;

		// Update tab bar visibility for all windows when PIN state changes
		WindowManager.list.forEach((w: AppWindow) => WindowManager.updateTabBarVisibility(w));
	};

	checkPinTimeout (win: AppWindow, pinTimeout: number): void {
		if (!this.isPinChecked || !pinTimeout) {
			return;
		};

		const elapsed = Date.now() - this.lastActivityTime;
		if (elapsed >= pinTimeout) {
			this.isPinChecked = false;
			this.pinCheck(win);
		};
	};

	/**
	 * Starts or restarts the centralized pin timeout timer.
	 * Called when pin is enabled or user activity is detected.
	 * @param {BrowserWindow} win - The window (not used, for API consistency)
	 * @param {number} pinTimeout - Timeout in milliseconds
	 */
	startPinTimer (win: AppWindow, pinTimeout: number): void {
		if (!pinTimeout || !this.isPinChecked) {
			return;
		};

		this.pinTimeValue = pinTimeout;
		this.lastActivityTime = Date.now();

		this.stopPinTimer();
		this.pinTimer = setTimeout(() => {
			if (!this.isPinChecked) {
				return;
			};

			this.isPinChecked = false;
			this.pinCheck();
		}, pinTimeout);
	};

	/**
	 * Resets the pin timer due to user activity.
	 * Called from any renderer when user activity is detected.
	 */
	resetPinTimer (win: AppWindow): void {
		if (!this.isPinChecked || !this.pinTimeValue) {
			return;
		};

		this.lastActivityTime = Date.now();

		this.stopPinTimer();
		this.pinTimer = setTimeout(() => {
			if (!this.isPinChecked) {
				return;
			};

			this.isPinChecked = false;
			this.pinCheck();
		}, this.pinTimeValue);
	};

	/**
	 * Stops the pin timer.
	 * Called when pin is disabled or user logs out.
	 */
	stopPinTimer (win?: AppWindow): void {
		if (this.pinTimer) {
			clearTimeout(this.pinTimer);
			this.pinTimer = null;
		};
	};

	setTheme (win: AppWindow, theme: string): void {
		const isDesktopTheme = WindowChrome.useColors();

		// The user asked for something else than the colors of the Omarchy theme, which would hide the choice
		this.setConfig(win, isDesktopTheme ? { theme, omarchyColors: false } : { theme });

		if (isDesktopTheme) {
			this.windowChromeChanged();
		};

		Util.setNativeThemeSource();

		this.setBackground(win);

		WindowManager.sendToAll('set-theme', theme);
		WindowManager.sendToAllTabs('set-theme', theme);
	};

	setBackground (win: AppWindow | null): void {
		const useTransparent = Util.isWayland() && !Util.isKDE();
		// A renderer can still have stale theme state while starting or receiving a theme change.
		const viewBgColor = Util.getBgColor(Util.getTheme());
		const bgColor = useTransparent ? '#00000000' : viewBgColor;

		BrowserWindow.getAllWindows().forEach((win: AppWindow) => {
			if (!win || win.isDestroyed()) {
				return;
			};

			win.setBackgroundColor(bgColor);
			for (const view of win.views || []) {
				if (view.webContents && !view.webContents.isDestroyed()) {
					view.setBackgroundColor(viewBgColor);
				};
			};
		});
	};

	setZoom (win: AppWindow, zoom: number): void {
		zoom = Number(zoom) || 0;
		zoom = Math.max(-5, Math.min(5, zoom));

		// Every tab has a zoom of its own there, see WindowManager.fitZoom
		if (WindowChrome.isTiling()) {
			this.setConfig(win, { zoom });
			WindowManager.list.forEach((w: AppWindow) => WindowManager.fitZoom(w));
			return;
		};

		const view = Util.getActiveView(win);
		if (view && view.webContents) {
			view.webContents.setZoomLevel(zoom);
			Util.sendToActiveTab(win, 'zoom');
		};
		this.setConfig(win, { zoom });
	};

	/** Tells every window what its title bar and colors are now: a switch in Settings, a new Omarchy theme, other window buttons */
	windowChromeChanged (): void {
		const state = WindowChrome.getState();

		Util.setNativeThemeSource();
		this.setBackground(null);

		for (const win of WindowManager.list) {
			if (!win || win.isDestroyed()) {
				continue;
			};

			for (const contents of [ win.webContents, ...(win.views || []).map(it => it.webContents) ]) {
				if (contents && !contents.isDestroyed()) {
					// The preload script applies it, then the page reads it. Two channels, a page drops every listener of its own
					contents.send('window-chrome-apply', state);
					contents.send('window-chrome', state);
				};
			};

			WindowManager.updateTabBarVisibility(win);
		};
	};

	setOmarchyColors (win: AppWindow, v: boolean): void {
		this.setConfig(win, { omarchyColors: v }, () => this.windowChromeChanged());
	};

	setOmarchyStyle (win: AppWindow, v: boolean): void {
		this.setConfig(win, { omarchyStyle: v }, () => this.windowChromeChanged());
	};

	/** A live window can't get its title bar back, so the choice comes with a restart */
	setSystemTitleBar (win: AppWindow, v: boolean): void {
		this.setConfig(win, { systemTitleBar: v }, () => this.exit(win, '', true, false));
	};

	setHideTray (win: AppWindow, show: boolean): void {
		ConfigManager.set({ hideTray: !show }, () => {
			Util.send(win, 'config', ConfigManager.config);
			this.initMenu(win);
		});
	};

	setMenuBarVisibility (win: AppWindow, show: boolean): void {
		ConfigManager.set({ showMenuBar: show }, () => {
			Util.send(win, 'config', ConfigManager.config);

			// Notify tabs.html about menu bar visibility change
			Util.send(win, 'set-menu-bar-visibility', show);

			// Clear any temporary visibility override
			delete win.tempMenuBarVisible;

			// Update tab bar height when menu bar visibility changes
			WindowManager.updateTabBarVisibility(win);

			WindowManager.updateMenuBar(win);
		});
	};

	// Temporary menu bar visibility for Alt key toggle (doesn't persist to config)
	setMenuBarTemporaryVisibility (win: AppWindow, show: boolean): void {
		const { config } = ConfigManager;

		// Only allow temporary show when menu bar is hidden by config
		if (config.showMenuBar) {
			return;
		};

		if (show) {
			win.tempMenuBarVisible = true;
		} else {
			delete win.tempMenuBarVisible;
		};

		// Update view bounds
		WindowManager.updateTabBarVisibility(win);
	};

	setHideSidebar (win: AppWindow, v: boolean): void {
		WindowManager.sendToAllTabs('set-hide-sidebar', v);
	};

	setSendTyping (win: AppWindow, v: boolean): void {
		WindowManager.sendToAllTabs('set-send-typing', v);
	};

	setAlwaysShowTabs (win: AppWindow, show: boolean): void {
		this.setConfig(win, { alwaysShowTabs: show }, () => {
			WindowManager.updateTabBarVisibility(win);
		});
	};

	setHardwareAcceleration (win: AppWindow, enabled: boolean): void {
		const store = getSafeStorage();

		store.set('hardwareAcceleration', enabled);
		this.setConfig(win, { hardwareAcceleration: enabled }, () => this.exit(win, '', true, false));
	};

	spellcheckAdd (win: AppWindow, s: string): void {
		win.webContents.session.addWordToSpellCheckerDictionary(s);
	};

	keytarSet (win: AppWindow, key: string, value: string): void {
		if (key && value) {
			keytar.setPassword(KEYTAR_SERVICE, key, value);
		};
	};

	/**
	 * Writes text to the system clipboard from the main process. The renderer's copy goes through
	 * execCommand, which Chromium only honours inside a page gesture; an app-menu click is not one
	 */
	clipboardWrite (win: AppWindow, text: string): Promise<void> {
		return clipboard.writeText(String(text || ''));
	};

	async keytarGet (win: AppWindow, key: string): Promise<string | null> {
		const maxRetries = is.windows ? 3 : 1;
		const retryDelay = 500; // ms

		for (let attempt = 1; attempt <= maxRetries; attempt++) {
			let value: string | null = null;
			let shouldRetry = false;

			try {
				value = await keytar.getPassword(KEYTAR_SERVICE, key);
				shouldRetry = (value === null);
			} catch (err: unknown) {
				shouldRetry = true;
			};

			if (!shouldRetry || (attempt >= maxRetries)) {
				return value;
			};

			// On Windows, retry with delay as Credential Manager can be temporarily
			// unavailable after sleep/reboot
			await new Promise(resolve => setTimeout(resolve, retryDelay * attempt));
		};

		return null;
	};

	keytarDelete (win: AppWindow, key: string): void {
		keytar.deletePassword(KEYTAR_SERVICE, key);
	};

	updateCheck (win: AppWindow): void {
		if (this.isPinChecked || !(this as any).account) {
			UpdateManager.checkUpdate(false);
		};
	};

	updateDownload (win: AppWindow): void {
		UpdateManager.retry();
	};

	updateConfirm (win: AppWindow): void {
		this.exit(win, '', true, true);
	};

	updateCancel (win: AppWindow): void {
		UpdateManager.cancel();
	};

	async download (win: AppWindow, url: string, options: Record<string, any>): Promise<void> {
		const id = String(options?.id || '');

		// A tracked download carries an id: it reports progress to a sidebar row
		// and can be cancelled. Untracked ones — the save-as dialogs for QR codes
		// and cover images — go straight to the stack as before
		if (id) {
			// Passed through whole rather than hand-picked: the queue reads more
			// than an id and a directory — the file's identity is what lets it
			// recognise a copy already on disk — and a field dropped here fails
			// silently, costing a download nobody notices
			DownloadManager.start(win, {
				...options,
				id,
				url,
				directory: String(options.directory || ''),
			} as DownloadRequest);
			return;
		};

		await download(win, url, options);
	};

	downloadCancel (win: AppWindow, id: string): void {
		DownloadManager.cancel(String(id || ''));
	};

	winCommand (win: AppWindow, cmd: string, param: Record<string, any>): void {
		WindowManager.command(win, cmd, param);
	};

	openWindow (win: AppWindow, route: string, token: string): void {
		WindowManager.createMain({ route, token, isChild: true });
	};

	openWindows (win: AppWindow, routes: string[], token: string): void {
		if (!routes || !routes.length) {
			return;
		};

		for (const route of routes) {
			WindowManager.createMain({ route, token, isChild: true });
		};
	};

	openTab (win: AppWindow, data: TabData & Record<string, any>, options?: CreateTabOptions): boolean {
		// Block new tabs while PIN check is required
		if (this.hasPinSet && !this.isPinChecked) {
			return false;
		};

		const { isPinned, ...rest } = data || {};
		const route = rest.route || '';

		// Check if a pinned tab with this route already exists
		if (route) {
			const existing = WindowManager.findTabByRoute(win, route);
			if (existing && existing.data && existing.data.isPinned) {
				WindowManager.setActiveTab(win, existing.id);
				return true;
			};
		};

		if (options?.fireAnalytics) {
			Util.sendToActiveTab(win, 'analyticsEvent', 'AddTab', { route: 'Navigation' });
		};

		WindowManager.createTab(win, rest, options);
		return false;
	};

	switchToTabByRoute (win: AppWindow, route: string): boolean {
		const existing = WindowManager.findTabByRoute(win, route);
		if (existing && existing.data && existing.data.isPinned) {
			WindowManager.setActiveTab(win, existing.id);
			return true;
		};
		return false;
	};

	openTabs (win: AppWindow, tabs: { data?: TabData }[]): void {
		if (!tabs || !tabs.length) {
			return;
		};

		for (const tab of tabs) {
			const route = tab.data?.route || '';

			// Skip if a tab with this route already exists
			if (route && WindowManager.findTabByRoute(win, route)) {
				continue;
			};

			WindowManager.createTab(win, tab.data, { setActive: false });
		};
	};

	openUrl (win: AppWindow, url: string): void {
		shell.openExternal(url);
	};

	/**
	 * Reveals a file in the system file manager with the file itself selected —
	 * Finder, Explorer or whatever the desktop provides. This is where a
	 * download lands when opening it would do something other than view it.
	 */
	showInFolder (win: AppWindow, fp: string): void {
		if (!fp || !fs.existsSync(fp)) {
			Util.log('error', '[Api].showInFolder: Invalid path:', fp);
			return;
		};

		shell.showItemInFolder(path.normalize(fp));
	};

	openPath (win: AppWindow, fp: string): void {
		if (!fp || !fs.existsSync(fp)) {
			Util.log('error', '[Api].openPath: Invalid path:', fp);
			return;
		};

		fp = path.normalize(fp);

		if (is.macos) {
			execFile('open', [ fp ], (err) => {
				if (err) {
					Util.log('error', '[Api].openPath error:', err);
				};
			});
		} else
		if (is.windows) {
			exec(`start "" "${fp}"`, { shell: 'cmd.exe' }, (err) => {
				if (err) {
					Util.log('error', '[Api].openPath error:', err);
				};
			});
		} else
		if (is.linux) {
			execFile('xdg-open', [ fp ], (err) => {
				if (err) {
					Util.log('error', '[Api].openPath error:', err);
				};
			});
		};
	};

	shutdown (win: AppWindow, relaunch: boolean, isUpdate: boolean): void {
		Util.log('info', '[Api].shutdown, relaunch: ' + relaunch + ', isUpdate: ' + isUpdate);

		// Flush browser localStorage to disk before exiting
		try {
			session.defaultSession.flushStorageData();
		} catch (e: unknown) {
			console.error('[Api].shutdown: Failed to flush storage data:', (e as Error).message);
		};

		if (relaunch) {
			if (isUpdate) {
				UpdateManager.relaunch();
			} else {
				app.relaunch();
				app.exit(0);
			};
		} else {
			app.exit(0);
		};
	};

	exit (win: AppWindow | null, signal: string, relaunch: boolean, isUpdate?: boolean): void {
		if ((app as any).isQuiting) {
			return;
		};

		(app as any).isQuiting = true;
		// AI apps: the endpoint file goes and a copied key leaves the clipboard before heart stops (app.exit skips will-quit)
		aiConnect.shutdown();

		// Save tabs before closing
		WindowManager.saveTabs(win);

		if (win && !win.isDestroyed()) {
			win.hide();
		};

		Util.log('info', '[Api].exit, relaunch: ' + relaunch + ', isUpdate: ' + isUpdate);

		// Send shutdown start to all tabs and wait for them to close their sessions
		this.closeAllTabSessions(win).then(() => {
			Util.send(win, 'shutdownStart');
			// AI apps: the clipboard's clear started above is asynchronous (Electron 45); it ends before the process does (at most 1 s)
			Server.stop(signal).then(() => aiConnect.settled(1000)).then(() => this.shutdown(win, relaunch, isUpdate));
		});
	};

	/**
	 * Closes sessions for all tabs in the window
	 * @param {BrowserWindow} win - The window
	 * @returns {Promise} Resolves when all sessions are closed
	 */
	closeAllTabSessions (win: AppWindow | null): Promise<void[]> {
		if (!win || win.isDestroyed() || !win.views || win.views.length === 0) {
			return Promise.resolve([]);
		};

		const timeout = 5000; // 5 second timeout per tab
		const promises = win.views.map((view: TabView) => {
			return new Promise<void>(resolve => {
				if (!view.webContents || view.webContents.isDestroyed()) {
					resolve();
					return;
				};

				let handler: ((event: Electron.IpcMainEvent, readyTabId: string) => void) | null = null;

				const cleanup = () => {
					if (handler) {
						ipcMain.removeListener('tab-session-closed', handler);
					};
					resolve();
				};

				const timeoutId = setTimeout(() => {
					Util.log('warn', `[Api].closeAllTabSessions: Timeout waiting for tab ${view.id} to close session`);
					cleanup();
				}, timeout);

				// Listen for the tab to signal it's ready to close
				handler = (event: Electron.IpcMainEvent, readyTabId: string) => {
					if (readyTabId === view.id) {
						clearTimeout(timeoutId);
						cleanup();
					};
				};

				ipcMain.on('tab-session-closed', handler);

				// Tell the tab to close its session
				Util.sendToTab(win, view.id, 'close-session');
			});
		});

		return Promise.all(promises);
	};

	setChannel (win: AppWindow, id: string): void {
		UpdateManager.setChannel(id);
		this.setConfig(win, { channel: id }, () => {
			this.initMenu(win);
		});
	};

	setInterfaceLang (win: AppWindow, lang: string): void {
		ConfigManager.set({ interfaceLang: lang }, () => {
			WindowManager.reloadAll();
			this.initMenu(win);
		});
	};

	initMenu (win: AppWindow): void {
		MenuManager.initMenu();
		MenuManager.initTray();
		MenuManager.initGlobalShortcuts();
	};

	getGlobalShortcutStatus (win: AppWindow): { registered: boolean; unavailable: boolean } {
		return MenuManager.getGlobalShortcutStatus();
	};

	quickSearchClose (win: AppWindow): void {
		WindowManager.hideQuickSearch();
	};

	// A result picked in the quick search panel opens in the main window
	quickSearchOpen (win: AppWindow, route: string): void {
		WindowManager.hideQuickSearch();
		MenuManager.winShowForce(target => Util.send(target, 'route', route));
	};

	setSpellingLang (win: AppWindow, languages: string[]): void {
		languages = languages || [];

		win.webContents.session.setSpellCheckerLanguages(languages);
		win.webContents.session.setSpellCheckerEnabled(languages.length ? true : false);

		this.setConfig(win, { languages });
	};

	setBadge (win: AppWindow, t: string): void {
		if (is.macos) {
			app.dock.setBadge(t);
		};
	};

	setUserDataPath (win: AppWindow, p: string): void {
		this.setConfig(win, { userDataPath: p });
		app.setPath('userData', p);
		// AI apps keep their registry in the profile folder
		aiConnect.setUserData(app.getPath('userData'));
		WindowManager.sendToAllTabs('data-path', Util.dataPath());
	};

	showLinkApproval (win: AppWindow, param: Record<string, any>): void {
		LinkApproval.request(param as any, win.id);
	};

	linkApprovalSpaces (win: AppWindow, param: Record<string, any>): void {
		LinkApproval.updateSpaces(win.id, param.spaces || []);
	};

	hideLinkApproval (win: AppWindow, param: Record<string, any>): void {
		LinkApproval.hide(param.clientInfo);
	};

	/** Response of AccountLocalLinkApproveChallenge, relayed back by the renderer that sent it. */
	linkApprovalResult (win: AppWindow, param: Record<string, any>): void {
		LinkApproval.result(param as any);
	};

	/** Allow or Deny pressed in the approval window, which has no session to send the RPC itself. */
	linkApprovalDecision (param: Record<string, any>): void {
		LinkApproval.decide(param as any);
	};

	reload (win: AppWindow, route: string): void {
		const view = Util.getActiveView(win);
		if (view && view.webContents && !view.webContents.isDestroyed()) {
			// Only update route if a valid one is provided, otherwise keep the existing route
			if (route) {
				view.data = { ...view.data, route };
			};
			view.webContents.reload();
		};
	};

	moveNetworkConfig (win: AppWindow, src: string): { error?: string; path?: string } {
		if (!path.extname(src).match(/yml|yaml/i)) {
			return { error: `Invalid file extension: ${path.extname(src)}. Required YAML` };
		};

		const dst = path.join(Util.userPath(), 'config.yaml');
		try {
			fs.copyFileSync(src, dst);
			return { path: dst };
		} catch (e: unknown) {
			return { error: (e as Error).message };
		};
	};

	shortcutExport (win: AppWindow, dst: string, data: Record<string, any>): void {
		try {
			fs.writeFileSync(path.join(dst, 'shortcut.json'), JSON.stringify(data, null, '\t'), 'utf8');
		} catch (err) {};
	};

	shortcutImport (win: AppWindow, src: string): Record<string, any> {
		let data: Record<string, any> = {};
		if (fs.existsSync(src)) {
			try { data = JSON.parse(fs.readFileSync(src, 'utf8')); } catch (err) {};
		};
		return data;
	};

	focusWindow (win: AppWindow): void {
		if (!win || win.isDestroyed()) {
			return;
		};

		win.show();
		win.focus();
		win.setAlwaysOnTop(true);
		win.setAlwaysOnTop(false);
	};

	async checkDiskSpace (win: AppWindow): Promise<Record<string, any>> {
		return await checkDiskSpace(app.getPath('userData'));
	};

	async linuxDistro (win: AppWindow): Promise<{ os: string; name: string; release: string; code: string }> {
		const fallback = { os: 'Unknown', name: 'Unknown', release: '', code: '' };

		// Per the os-release spec the first file that exists wins, even if empty.
		// lsb-release covers distros that predate os-release.
		const paths = [ '/etc/os-release', '/usr/lib/os-release', '/etc/lsb-release' ];

		// Inside Flatpak /etc/os-release describes the runtime (Freedesktop SDK), the user's distro is in /run/host.
		// Only trust it under Flatpak: systemd-nspawn also provides /run/host/os-release, but there /etc is the real desktop OS.
		if (fs.existsSync('/.flatpak-info')) {
			paths.unshift('/run/host/os-release');
		};

		let content = '';
		for (const p of paths) {
			try {
				content = fs.readFileSync(p, 'utf8');
				break;
			} catch (e) {};
		};

		if (!content) {
			Util.log('error', '[Api].linuxDistro: no os-release or lsb-release data found');
			return fallback;
		};

		const vars = new Map<string, string>();

		for (const line of content.split('\n')) {
			const trimmed = line.trim();
			const eq = trimmed.indexOf('=');

			if (!trimmed || trimmed.startsWith('#') || (eq < 0)) {
				continue;
			};

			const key = trimmed.slice(0, eq).trim().toLowerCase();
			const value = trimmed.slice(eq + 1).trim().replace(/^(['"])(.*)\1$/, '$2');

			vars.set(key, value);
		};

		return {
			os: vars.get('id') || vars.get('distrib_id') || fallback.os,
			name: vars.get('pretty_name') || vars.get('name') || vars.get('distrib_description') || fallback.name,
			release: vars.get('version_id') || vars.get('distrib_release') || '',
			code: vars.get('version_codename') || vars.get('distrib_codename') || '',
		};
	};

	menu (win: AppWindow): void {
		MenuManager.menu.popup({ x: 12, y: 44 });
	};

	/** The main menu of a Linux title bar, under its button */
	mainMenu (win: AppWindow, param: { x: number; y: number }): void {
		const { x, y } = param || {};

		MenuManager.setWindow(win);
		MenuManager.menu.popup({ window: win, x: Math.round(Number(x) || 0), y: Math.round(Number(y) || 0) });
	};

	minimize (win: AppWindow): void {
		win.minimize();
	};

	maximize (win: AppWindow): void {
		win.isMaximized() ? win.unmaximize() : win.maximize();
	};

	close (win: AppWindow): void {
		win.close();
	};

	toggleFullScreen (win: AppWindow): void {
		win.setFullScreen(!win.isFullScreen());
	};

	getTabs (win: AppWindow): { tabs: { id: string; data: TabData }[]; id: string; isVisible: boolean } {

		return {
			tabs: (win.views || []).map((it: TabView) => ({ id: it.id, data: it.data })),
			id: win.activeTabId || win.views?.[0]?.id,
			isVisible: WindowManager.hasTabs(win),
		};
	};

	setActiveTab (win: AppWindow, id: string): void {
		WindowManager.setActiveTab(win, id);
	};

	getTab (win: AppWindow, id: string): { id: string; data: TabData } | null {
		const view = (win.views || []).find((it: TabView) => it.id == id);
		return view ? { id: view.id, data: view.data } : null;
	};

	updateTab (win: AppWindow, id: string, data: Partial<TabData>): void {
		WindowManager.updateTab(win, id, data);
	};

	removeTab (win: AppWindow, id: string, updateActive: boolean): void {
		WindowManager.removeTab(win, id, updateActive);
	};

	closeOtherWindows (win: AppWindow): void {
		WindowManager.closeOtherWindows(win);
	};

	closeOtherTabs (win: AppWindow, id: string, forced: boolean): void {
		WindowManager.closeOtherTabs(win, id, forced);
	};

	openRouteInTab (win: AppWindow, route: string, data: Partial<TabData>): void {
		WindowManager.openRouteInTab(win, route, data);
	};

	openSpaceInTab (win: AppWindow, spaceId: string, spaceType: number): void {
		WindowManager.openSpaceInTab(win, spaceId, spaceType);
	};

	pinTab (win: AppWindow, id: string): void {
		WindowManager.pinTab(win, id);
	};

	unpinTab (win: AppWindow, id: string): void {
		WindowManager.unpinTab(win, id);
	};

	showTabContextMenu (win: AppWindow, param: { tabId: string; isPinned?: boolean }): void {
		const { tabId, isPinned } = param || {};

		if (!tabId) {
			return;
		};

		const items: Electron.MenuItemConstructorOptions[] = [];

		if (isPinned) {
			items.push({
				label: Util.translate('electronMenuTabUnpin'),
				click: () => {
					WindowManager.unpinTab(win, tabId);
					Util.sendToActiveTab(win, 'analytics', 'UnpinTab');
				},
			});
		} else {
			items.push({
				label: Util.translate('electronMenuTabPin'),
				click: () => {
					WindowManager.pinTab(win, tabId);
					Util.sendToActiveTab(win, 'analytics', 'PinTab');
				},
			});
		};

		const isLastPinned = isPinned && (win.views.length <= 1);

		if (!isLastPinned) {
			items.push({ type: 'separator' });

			items.push({
				label: Util.translate('electronMenuTabClose'),
				click: () => WindowManager.removeTab(win, tabId, true),
			});

			items.push({
				label: Util.translate('electronMenuTabCloseOtherTabs'),
				click: () => WindowManager.closeOtherTabs(win, tabId),
			});
		};

		const menu = Menu.buildFromTemplate(items);
		menu.popup({
			window: win,
			callback: () => {
				Util.send(win, 'tab-context-menu-closed');
			},
		} as any);
	};

	reorderTabs (win: AppWindow, tabIds: string[]): void {
		WindowManager.reorderTabs(win, tabIds);
	};

	tabShowTooltip (win: AppWindow, data: Record<string, any>): void {
		Util.sendToActiveTab(win, 'tab-show-tooltip', data);
	};

	tabHideTooltip (win: AppWindow): void {
		Util.sendToActiveTab(win, 'tab-hide-tooltip');
	};

	setTabsDimmer (win: AppWindow, show: boolean): void {
		Util.send(win, 'set-tabs-dimmer', show);
	};

	getWindowBounds (win: AppWindow): Bounds | null {
		return WindowManager.getBounds(win);
	};

	getCursorScreenPoint (win: AppWindow): { x: number; y: number } {
		const { screen } = require('electron');
		return screen.getCursorScreenPoint();
	};

	/**
	 * Detaches a tab from its window, either creating a new window or moving to an existing one
	 * @param {BrowserWindow} win - Source window
	 * @param {Object} param - Parameters { tabId, mouseX, mouseY }
	 */
	detachTab (win: AppWindow, param: { tabId: string; mouseX: number; mouseY: number }): void {
		const { tabId, mouseX, mouseY } = param || {};

		if (!tabId || !win || !win.views) {
			return;
		};

		// Don't detach if this is the only tab
		if (win.views.length <= 1) {
			return;
		};

		// Find the tab to detach
		const tab = win.views.find((it: TabView) => it.id == tabId);
		if (!tab) {
			return;
		};

		// Get tab data before removing
		const tabData = { ...tab.data };

		// Check if there's another window at the mouse position
		const targetWin = this.getWindowAtPoint(mouseX, mouseY, win);

		if (targetWin) {
			// Transfer tab to existing window
			this.transferTabToWindow(win, targetWin, tabId, tabData);
		} else {
			// Create new window with this tab
			this.createWindowFromTab(win, tabId, tabData, mouseX, mouseY);
		};
	};

	/**
	 * Finds a window at the given screen coordinates, excluding a specific window
	 * @param {number} x - Screen X coordinate
	 * @param {number} y - Screen Y coordinate
	 * @param {BrowserWindow} excludeWin - Window to exclude from search
	 * @returns {BrowserWindow|null}
	 */
	getWindowAtPoint (x: number, y: number, excludeWin: AppWindow): AppWindow | null {
		for (const win of WindowManager.list) {
			if (win === excludeWin || win.isDestroyed() || win.isApproval) {
				continue;
			};

			const bounds = WindowManager.getBounds(win);
			if (!bounds) {
				continue;
			};

			if (x >= bounds.x && x <= bounds.x + bounds.width &&
				y >= bounds.y && y <= bounds.y + bounds.height) {
				return win;
			};
		};

		return null;
	};

	/**
	 * Transfers a tab from source window to target window
	 * @param {BrowserWindow} sourceWin - Source window
	 * @param {BrowserWindow} targetWin - Target window
	 * @param {string} tabId - Tab ID to transfer
	 * @param {Object} tabData - Tab data
	 */
	transferTabToWindow (sourceWin: AppWindow, targetWin: AppWindow, tabId: string, tabData: TabData): void {
		// Create tab in target window first
		WindowManager.createTab(targetWin, tabData, { setActive: true });

		// Remove tab from source window after target is ready
		setTimeout(() => {
			WindowManager.removeTab(sourceWin, tabId, true);
			// Focus target window once after removal is done
			if (targetWin && !targetWin.isDestroyed()) {
				targetWin.focus();
			};
		}, 100);
	};

	/**
	 * Creates a new window from a detached tab
	 * @param {BrowserWindow} sourceWin - Source window
	 * @param {string} tabId - Tab ID to detach
	 * @param {Object} tabData - Tab data
	 * @param {number} mouseX - Mouse X screen coordinate
	 * @param {number} mouseY - Mouse Y screen coordinate
	 */
	createWindowFromTab (sourceWin: AppWindow, tabId: string, tabData: TabData, mouseX: number, mouseY: number): void {
		// Get source window size
		const sourceBounds = WindowManager.getBounds(sourceWin);
		const width = sourceBounds?.width;
		const height = sourceBounds?.height;

		// Create new window first, then remove tab from source (to avoid race conditions)
		const newWin = WindowManager.createMain({
			isChild: true,
			initialBounds: { x: mouseX - 50, y: mouseY - 20, width, height },
			initialTabData: tabData,
		});

		// Remove tab from source window after new window is created
		setTimeout(() => {
			WindowManager.removeTab(sourceWin, tabId, true);
			// Focus new window once after removal is done
			if (newWin && !newWin.isDestroyed()) {
				newWin.focus();
			};
		}, 100);
	};

	notification (win: AppWindow, param: { id?: string; title?: string; text?: string; cmd?: string; payload?: any; silent?: boolean }): void {
		const { id, title, text, cmd, payload, silent = true } = param || {};

		if (!text) {
			return;
		};

		// Prevent duplicate notifications across tabs
		if (id && this.shownNotificationIds.has(id)) {
			return;
		};

		if (id) {
			this.shownNotificationIds.add(id);

			// Clean up old notification IDs after 30 seconds
			setTimeout(() => this.shownNotificationIds.delete(id), 30000);
		};

		const notification = new Notification({
			title: String(title || ''),
			body: String(text || ''),
			silent,
		});

		notification.on('click', () => {
			this.focusWindow(win);

			if (cmd) {
				Util.sendToActiveTab(win, 'notification-callback', cmd, payload);
			};
		});

		notification.show();
	};

	notificationSound (_win: AppWindow): void {
		shell.beep();
	};

	payloadBroadcast (win: AppWindow, payload: { type: string; [key: string]: any }): void {
		if (payload.type == 'openObject') {
			this.focusWindow(win);
		};

		Util.sendToActiveTab(win, 'payload-broadcast', payload);
	};

	// ---------------------- AI apps (Settings ▸ AI apps) ---------------------- //
	// One plain object per call, validated by the service. Callers pass main.ts's sender gate first.

	aiConnectList (win: AppWindow, param: any) {
		return aiConnect.list(param);
	};

	aiConnectPlan (win: AppWindow, param: any) {
		return aiConnect.plan(param);
	};

	aiConnectApply (win: AppWindow, param: any) {
		return aiConnect.apply(param);
	};

	aiConnectRecordManual (win: AppWindow, param: any) {
		return aiConnect.recordManual(param);
	};

	aiConnectUpdate (win: AppWindow, param: any) {
		return aiConnect.update(param);
	};

	aiConnectRemove (win: AppWindow, param: any) {
		return aiConnect.remove(param);
	};

	aiConnectRevoked (win: AppWindow, param: any) {
		return aiConnect.revoked(param);
	};

	aiConnectCheck (win: AppWindow, param: any) {
		// The API's live state is read inside the queued check, right before a heal (A1)
		return aiConnect.check(param);
	};

	aiConnectProbe (win: AppWindow, param: any) {
		return aiConnect.probe(param);
	};

	aiConnectStepDone (win: AppWindow, param: any) {
		return aiConnect.stepDone(param);
	};

	aiConnectRestartApp (win: AppWindow, param: any) {
		return aiConnect.restartApp(param);
	};

	aiConnectReveal (win: AppWindow, param: any) {
		return aiConnect.reveal(param);
	};

	aiConnectOpenApp (win: AppWindow, param: any) {
		return aiConnect.openApp(param);
	};

	aiConnectClaimNudge (win: AppWindow, param: any) {
		return aiConnect.claimNudge(param);
	};

	aiConnectBundleInfo (win: AppWindow, param: any) {
		return aiConnect.bundleInfo(param);
	};

	aiConnectOrphan (win: AppWindow, param: any) {
		return aiConnect.orphan(param);
	};

	aiConnectRetire (win: AppWindow, param: any) {
		return aiConnect.retire(param);
	};

	aiConnectCopySecret (win: AppWindow, param: any) {
		return aiConnect.copySecret(param);
	};

	aiConnectMintIntent (win: AppWindow, param: any) {
		return aiConnect.mintIntent(param);
	};

};

export default new Api();
