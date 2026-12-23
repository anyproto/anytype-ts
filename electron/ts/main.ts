'use strict';

declare global {
	var serverAddress: string;
	var localApiSecret: string;
}

// Suppress EPIPE errors when parent pipe closes during shutdown
process.stdout?.on?.('error', () => {});
process.stderr?.on?.('error', () => {});

import { app, BrowserWindow, session, nativeTheme, ipcMain, powerMonitor, dialog, contentTracing, globalShortcut } from 'electron';
import { is, fixPathForAsarUnpack } from 'electron-util';
import path from 'path';
import storage from 'electron-json-storage';
import * as remote from '@electron/remote/main';
import { installNativeMessagingHost } from './lib/installNativeMessagingHost';
import { getSafeStorage } from './safeStorage';
import { installExtension } from '@tomjs/electron-devtools-installer';
import Api from './api';
import ConfigManager from './config';
import UpdateManager from './update';
import MenuManager from './menu';
import WindowManager from './window';
import WindowChrome from './windowChrome';
import Server from './server';
import DownloadManager from './download';
import { registerChatStatus } from './chatStatus';
import { powerState, parseDropList, PowerEvent } from './lib/powerState';
import { registerEmbedScheme, handleEmbedScheme, EMBED_ORIGIN } from './lib/embedProtocol';
import { registerPermissionHandlers, onSelectClientCertificate } from './lib/permissions';
import { aiConnectSenderAllowed } from './lib/aiConnect/validate';
import { aiConnect } from './lib/aiConnect';
import Util from './util';
import Cors from '../json/cors.json';
import { AppWindow } from './types';

const protocol = 'anytype';
const binPath = fixPathForAsarUnpack(path.join(__dirname, 'dist', `anytypeHelper${is.windows ? '.exe' : ''}`));
const store = getSafeStorage();
registerChatStatus();

// gRPC DevTools extension ID
const GRPC_DEVTOOLS_ID = 'fohdnlaeecihjiendkfhifhlgldpeopm';

// Fix notifications app name
if (is.windows) {
	app.setAppUserModelId(app.name);
};

storage.setDataPath(app.getPath('userData'));
registerEmbedScheme();

const csp: string[] = [];

let deeplinkingUrl: string = '';
let waitLibraryPromise: Promise<any> | null = null;
let mainWindow: AppWindow | null = null;
let isReady: boolean = false;

// In production the app's own pages allow no inline scripts, so javascript: links and injected inline script elements do not run there
const cspApp: string[] = [];

for (const i in Cors) {
	const list: string[] = (Cors as any)[i];

	csp.push([ i ].concat(list).join(' '));
	cspApp.push([ i ].concat((i == 'script-src-elem') ? list.filter(it => it != `'unsafe-inline'`) : list).join(' '));
};

app.commandLine.appendSwitch('ignore-connections-limit', 'localhost, 127.0.0.1');
app.commandLine.appendSwitch('gtk-version', '3');
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=4096');

// Wayland: ozone-platform is now configured via .desktop files instead of runtime detection
// Users can choose anytype.desktop (native Wayland) or anytype-xwayland.desktop (XWayland)

// GPU/Hardware acceleration settings
// Check for --disable-gpu CLI argument or stored setting
const disableGpu = process.argv.includes('--disable-gpu') || (store.get('hardwareAcceleration') === false);

if (disableGpu) {
	app.disableHardwareAcceleration();
	app.commandLine.appendSwitch('disable-gpu');
	app.commandLine.appendSwitch('disable-gpu-compositing');

	console.log('[GPU] Hardware acceleration disabled');
};

// On Linux, protocol registration is handled by registerLinuxProtocolHandler()
// which checks for an existing .desktop file before writing. Electron's built-in
// setAsDefaultProtocolClient would overwrite .desktop files on every launch.
if (!is.linux) {
	app.removeAsDefaultProtocolClient(protocol);

	if (!process.defaultApp) {
		app.setAsDefaultProtocolClient(protocol);
	};
};

if (!is.macos && (process.argv.length >= 2)) {
	if (process.defaultApp && !is.linux) {
		app.setAsDefaultProtocolClient(protocol, process.execPath, [ path.resolve(process.argv[1]) ]);
	};
	deeplinkingUrl = Util.canonicalDeepLink(process.argv.find(arg => arg.startsWith(`${protocol}://`)));
};

powerState.setDropList(parseDropList(process.env, process.argv, app.isPackaged));

if (powerState.getDropList().length) {
	Util.log('warn', '[PowerMonitor] debug drop hook active, dropping:', powerState.getDropList().join(','));
};

/**
 * Forwards every power event to the first main window (it reports AppSetDeviceState to the middleware).
 * The latest state is kept so renderers replay it after a reload and after account init.
 */
const onPowerEvent = (event: PowerEvent) => {
	const snapshot = powerState.onEvent(event);

	if (!snapshot) {
		Util.log('warn', `[PowerMonitor] ${event} dropped by the debug hook`);
		return;
	};

	// The quick search panel and approval windows never report device state
	const target = WindowManager.getFirstMainWindow();

	Util.log('info', `[PowerMonitor] ${event} seq: ${snapshot.seq} sent: ${Boolean(target)}`);

	if (target) {
		Util.send(target, 'power-event', event, snapshot.seq);
	};

	if (event != 'resume') {
		return;
	};

	// Delay reload to give GPU process time to recover from suspend.
	// Directly reload all tabs — route is preserved in view.data from initial load.
	setTimeout(() => {
		Util.log('info', '[PowerMonitor] reloading tabs after resume, seq:', snapshot.seq);

		for (const win of WindowManager.list) {
			if (!win || win.isDestroyed() || !win.views) {
				continue;
			};

			for (const view of win.views) {
				if (view && view.webContents && !view.webContents.isDestroyed()) {
					view.webContents.reload();
				};
			};
		};
	}, 1500);
};

powerMonitor.on('suspend', () => onPowerEvent('suspend'));
powerMonitor.on('resume', () => onPowerEvent('resume'));

// Sync IPC entry points are only served to pages from the app bundle
const isTrustedSender = (e: Electron.IpcMainEvent): boolean => Util.isTrustedUrl(e.senderFrame?.url);

ipcMain.on('storeGet', (e: Electron.IpcMainEvent, key: string) => { e.returnValue = isTrustedSender(e) ? store.get(key) : undefined; });
/** The endpoint file for AI apps follows the Local API settings and heart's bind outcome (aiConnect/endpoint.ts) */
const localApiChanged = (key: string): void => {
	if ((key == 'localApi') || (key == 'localApiBind')) {
		aiConnect.apiChanged(key);
	};
};

ipcMain.on('storeSet', (e: Electron.IpcMainEvent, key: string, value: any) => {
	e.returnValue = isTrustedSender(e) ? store.set(key, value) : undefined;
	localApiChanged(key);
});
ipcMain.on('storeDelete', (e: Electron.IpcMainEvent, key: string) => {
	e.returnValue = isTrustedSender(e) ? store.delete(key) : undefined;
	localApiChanged(key);
});
ipcMain.on('getTheme', (e: Electron.IpcMainEvent) => { e.returnValue = Util.getTheme(); });
ipcMain.on('getBgColor', (e: Electron.IpcMainEvent) => { e.returnValue = Util.getBgColor(Util.getTheme()); });
ipcMain.on('getWindowChrome', (e: Electron.IpcMainEvent) => { e.returnValue = WindowChrome.getState(); });
ipcMain.on('getConfig', (e: Electron.IpcMainEvent) => { e.returnValue = ConfigManager.config || {}; });

if (!is.development && !app.requestSingleInstanceLock()) {
	Api.exit(mainWindow, '', false, false);
	process.exit(0);
};

// heart's last Local API bind outcome belongs to one run of the app: a reloaded window restores it from here, a new
// start waits for heart's status event instead of trusting the previous run's. Only the instance that holds the
// lock clears it: a second process (a deep link on Windows / Linux) must not wipe the running app's value (H13)
store.delete('localApiBind');

remote.initialize();
Util.setAppPath(path.join(__dirname));

/**
 * Captures a full cold-start Chromium trace (main + renderer + GPU + network + CPU samples),
 * including the renderer's own User Timing marks (U.Perf — blink.user_timing category).
 *
 * Enable by launching with ANYTYPE_TRACE_STARTUP=1. Optional ANYTYPE_TRACE_DURATION (ms,
 * default 20000) bounds the capture window — bump it if the middleware/server is slow to start.
 * Electron records in the Perfetto protobuf format; the resulting .pftrace opens in https://ui.perfetto.dev.
 */
async function maybeStartStartupTrace () {
	const flag = String(process.env.ANYTYPE_TRACE_STARTUP || '').toLowerCase();
	if (![ '1', 'true', 'yes', 'on' ].includes(flag)) {
		return;
	};

	// Full contentTracing instruments the network service. In dev, Vite serves the app
	// unbundled (thousands of separate module requests) and we lift the localhost connection
	// limit, so the throttled net service can't establish all those parallel connections —
	// the renderer fails to load with ERR_CONNECTION_TIMED_OUT. Dev startup is dominated by
	// Vite transforms anyway and isn't representative of real resource loading, so skip it
	// here: use DevTools Performance (reload-record) in dev, and capture a real cold start
	// from a packaged build.
	if (is.development) {
		console.warn('[Trace] Startup tracing skipped in dev — it breaks Vite module loading (ERR_CONNECTION_TIMED_OUT). Use DevTools Performance reload-record in dev, or run a packaged build with ANYTYPE_TRACE_STARTUP=1.');
		return;
	};

	const duration = Number(process.env.ANYTYPE_TRACE_DURATION) || 20000;

	try {
		// Kept lean on purpose: 'toplevel' and 'disabled-by-default-devtools.timeline'
		// produce ~85% of trace volume (per-task scheduler/microtask noise) and most of the
		// tracing overhead, while everything needed for startup analysis — resource waterfall
		// ('loading'), JS flame chart (cpu_profiler samples + script eval/compile events via
		// 'devtools.timeline'), and our U.Perf marks ('blink.user_timing') — lives in the
		// cheap categories below.
		await contentTracing.startRecording({
			included_categories: [
				'devtools.timeline',
				'disabled-by-default-devtools.timeline.frame',
				'disabled-by-default-v8.cpu_profiler',
				'v8.execute',
				'blink.user_timing',
				'loading',
				'navigation',
			],
		});

		console.log(`[Trace] Recording startup for ${duration}ms…`);

		setTimeout(async () => {
			try {
				const out = path.join(app.getPath('userData'), `startup-trace-${Date.now()}.pftrace`);
				await contentTracing.stopRecording(out);

				console.log(`[Trace] Saved: ${out}`);
				console.log('[Trace] Open at https://ui.perfetto.dev');
			} catch (e) {
				console.error('[Trace] Failed to stop recording:', (e as Error).message);
			};
		}, duration);
	} catch (e) {
		console.error('[Trace] Failed to start recording:', (e as Error).message);
	};
};

function waitForLibraryAndCreateWindows () {
	const { userDataPath } = ConfigManager.config;

	WindowChrome.init(() => Api.windowChromeChanged());
	Util.setNativeThemeSource();

	let currentPath = app.getPath('userData');
	if (userDataPath && (userDataPath != currentPath)) {
		currentPath = userDataPath;
		app.setPath('userData', userDataPath);
	};

	// AI apps, on the profile this run really uses: no endpoint file before an account is selected, and no temp a
	// killed writer left in their settings folders
	aiConnect.startup(currentPath);
	Server.onCrash = () => aiConnect.shutdown();

	if (process.env.ANYTYPE_USE_SIDE_SERVER) {
		// use the grpc server started from the outside
		Server.setAddress(process.env.ANYTYPE_USE_SIDE_SERVER);
		waitLibraryPromise = Promise.resolve();
	} else {
		waitLibraryPromise = Server.start(binPath, currentPath);
	};

	// Read through to the Server rather than snapshotted: start() mints a fresh
	// secret per launch, so a snapshot taken here could hand a renderer a value
	// the running helper never registered. Published before the first window
	// exists; empty for an externally started helper, which has no parent pipe
	Object.defineProperty(global, 'localApiSecret', {
		configurable: true,
		get: () => Server.getSecret(),
	});

	Util.mkDir(Util.logPath());

	// Create windows immediately so renderer boot (process spawn, bundle
	// parse/eval, React mount) overlaps middleware startup instead of waiting
	// for it. The renderer obtains the gRPC address via Api.getServerAddress,
	// which resolves once the server is up (Server.whenReady)
	createWindow();
	isReady = true;

	waitLibraryPromise.then(() => {
		global.serverAddress = Server.getAddress();
	}, (err: Error) => {
		dialog.showErrorBox('Error: failed to run server', err.toString());
	});
};

// MacOs 12.2 (M1): doesn't fire on manual theme switch
nativeTheme.on('updated', () => {
	const isDark = Util.isDarkTheme();

	MenuManager.updateTrayIcon();
	Api.setBackground(null);

	WindowManager.sendToAll('native-theme', isDark);
	WindowManager.sendToAllTabs('native-theme', isDark);
});

function createWindow () {
	const savedWindows = WindowManager.loadAllWindows();
	const primaryRestored = savedWindows.length ? savedWindows[0] : undefined;

	mainWindow = WindowManager.createMain({
		route: Util.getRouteFromUrl(deeplinkingUrl),
		isChild: false,
		restoredTabs: primaryRestored,
	});

	// Restore remaining windows (if any) from saved state
	if (savedWindows.length > 1) {
		for (let i = 1; i < savedWindows.length; i++) {
			const state = savedWindows[i];
			try {
				WindowManager.createMain({
					isChild: true,
					initialBounds: state.bounds,
					restoredTabs: state,
				});
			} catch (e) {
				Util.log('error', `[main] Failed to restore window ${i}: ${(e as Error).message}`);
			};
		};
	};

	WindowManager.clearSavedTabs();

	mainWindow.on('close', (e: Electron.Event) => {
		Util.log('info', 'closeMain: ' + (app as any).isQuiting);

		if ((app as any).isQuiting) {
			return;
		};

		e.preventDefault();

		const onClose = () => {
			const { config } = ConfigManager;

			if (config.hideTray && (WindowManager.mainWindowCount() <= 1)) {
				Api.exit(mainWindow, '', false, false);
			} else {
				mainWindow.hide();
			};
		};

		if (mainWindow.isFullScreen()) {
			mainWindow.setFullScreen(false);
			mainWindow.once('leave-full-screen', () => onClose());
		} else {
			onClose();
		};
		return false;
	});

	UpdateManager.setWindow(mainWindow);
	UpdateManager.init();

	MenuManager.setWindow(mainWindow);
	MenuManager.initMenu();
	MenuManager.initTray();
	MenuManager.initDock();
	MenuManager.initGlobalShortcuts();

	installNativeMessagingHost();
	Util.registerLinuxProtocolHandler();

	// The approval window has no session and no Api id, so it reports the user's decision directly
	ipcMain.on('linkApprovalDecision', (e: Electron.IpcMainEvent, param: any) => {
		if (!isTrustedSender(e)) {
			Util.log('error', '[linkApprovalDecision] untrusted sender:', e.senderFrame?.url);
			return;
		};

		Api.linkApprovalDecision(param);
	});

	ipcMain.on('linkApprovalReady', (e: Electron.IpcMainEvent) => {
		WindowManager.sendApprovalPayloadTo(e.sender.id);
	});

	//ipcMain.removeHandler('Api');
	ipcMain.handle('Api', (e: Electron.IpcMainInvokeEvent, id: number, cmd: string, args: any[]) => {
		// Only pages served from the app bundle may call into the main process
		if (!Util.isTrustedUrl(e.senderFrame?.url)) {
			Util.log('error', '[Api] untrusted sender:', cmd, e.senderFrame?.url);
			return;
		};

		const win = BrowserWindow.fromId(id) as AppWindow | null;

		if (!win) {
			console.error('[Api] window is not defined', cmd, id);
			return;
		};

		// AI apps: only the active tab's top frame of a normal app window (not Quick Search, the approval
		// prompt, the tab strip, a background tab or a sub-frame); claiming the nudge also needs focus
		if (String(cmd || '').startsWith('aiConnect')) {
			const activeView = Util.getActiveView(win);
			const frame = e.senderFrame;
			const main = e.sender.mainFrame;
			const allowed = aiConnectSenderAllowed({
				isQuickSearch: !!win.isQuickSearch,
				isApproval: !!win.isApproval,
				isFocused: win.isFocused(),
				activeViewId: (activeView && !activeView.webContents.isDestroyed()) ? activeView.webContents.id : null,
			}, {
				cmd,
				senderId: e.sender.id,
				isMainFrame: !!frame && !!main && (frame.processId == main.processId) && (frame.routingId == main.routingId),
			});

			if (!allowed) {
				Util.log('warn', '[Api] aiConnect sender not allowed:', cmd);
				return;
			};
		};

		// For events that should only be processed once per broadcast,
		// skip if the sender is not the active tab
		if (Api.activeTabOnly?.has(cmd)) {
			const activeView = Util.getActiveView(win);

			if (!activeView || (e.sender.id !== activeView.webContents.id)) {
				return;
			};
		};

		if (Api[cmd]) {
			return Api[cmd].apply(Api, [ win ].concat(args || []));
		} else {
			console.error('[Api] method not defined:', cmd);
			return null;
		};
	});
};

app.on('select-client-certificate', onSelectClientCertificate);

// The preload bridge (window.Electron.Api) stays attached across navigations, so a page
// that was redirected away from the app bundle (e.g. via injected <meta http-equiv="refresh">)
// would inherit full access to the main process. Never let a webContents leave the app bundle.
app.on('web-contents-created', (e: Electron.Event, contents: Electron.WebContents) => {
	const guard = (event: Electron.Event, url: string) => {
		if (url.startsWith('devtools:') || Util.isTrustedUrl(url)) {
			return;
		};

		event.preventDefault();
		Util.log('error', '[Navigation] blocked:', url);
	};

	contents.on('will-navigate', (event: Electron.Event, url: string) => guard(event, url));

	// Subframes are embeds and third-party content, loading the app bundle would put them on the app's own origin
	const subframeGuard = (event: Electron.Event, url: string) => {
		if (Util.isTrustedUrl(url)) {
			event.preventDefault();
			Util.log('error', '[Navigation] blocked subframe:', url);
		};
	};

	// Embeds (subframes) legitimately follow redirects, the privileged main frame stays in the app bundle and subframes stay out of it
	contents.on('will-redirect', (event: Electron.Event, url: string, isInPlace: boolean, isMainFrame: boolean) => {
		if (isMainFrame) {
			guard(event, url);
		} else {
			subframeGuard(event, url);
		};
	});

	contents.on('will-frame-navigate', (details: Electron.Event<Electron.WebContentsWillFrameNavigateEventParams>) => {
		if (!details.isMainFrame) {
			subframeGuard(details, details.url);
		};
	});
});

app.on('ready', async () => {
	await maybeStartStartupTrace();

	handleEmbedScheme(fixPathForAsarUnpack(path.join(Util.appPath, 'dist')));
	registerPermissionHandlers(session.defaultSession, url => Util.isTrustedUrl(url), WindowManager.getUrlForNewTab());

	session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
		// Embeds and third-party frames keep the permissive policy, so does development where the dev server injects an inline React refresh preamble
		const policy = (!is.development && Util.isTrustedUrl(details.url)) ? cspApp : csp;

		callback({
			responseHeaders: {
				...details.responseHeaders,
				'Content-Security-Policy': [ policy.join('; ') ]
			}
		});
	});

	// Intercept requests and add referrer/origin for YouTube, normalize the embed origin for Kroki
	session.defaultSession.webRequest.onBeforeSendHeaders({
		urls: [
			'*://www.youtube.com/*',
			'*://www.youtube-nocookie.com/*',
			'*://kroki.io/*',
		],
	}, (details, callBack) => {
		const headers = details.requestHeaders;

		// Kroki rejects custom scheme origins and answers others with a wildcard, send the opaque origin embeds had on file://
		if (new URL(details.url).hostname === 'kroki.io') {
			if (headers['Origin'] === EMBED_ORIGIN) {
				headers['Origin'] = 'null';
			};

			callBack({ requestHeaders: headers });
			return;
		};

		// Detect missing, file:// or embed origin
		const currentOrigin = headers['Origin'];
		const isFileOrigin =
			!currentOrigin ||
			(currentOrigin === 'null') ||
			currentOrigin.startsWith('file://') ||
			(currentOrigin === EMBED_ORIGIN);

		if (isFileOrigin) {
			details.requestHeaders['Referer'] = 'https://localhost/';
			details.requestHeaders['Origin'] = 'https://localhost';
		};

		callBack({ requestHeaders: details.requestHeaders });
	});

	// Load gRPC DevTools extension in development mode
	if (is.development) {
		try {
			// Install the extension using electron-devtools-installer
			await installExtension(GRPC_DEVTOOLS_ID, {
				loadExtensionOptions: {
					allowFileAccess: true
				}
			});

			console.log(`gRPC DevTools extension installed`);
		} catch (e) {
			console.error('Failed to install gRPC DevTools extension:', e.message);
		};
	};

	// Opened files keep their copy under the temp scope so a second open costs
	// nothing. Sweeping the stale ones is the only maintenance that scope needs
	DownloadManager.prune();

	ConfigManager.init(waitForLibraryAndCreateWindows);
});

app.on('second-instance', (event, argv) => {
	Util.log('info', 'second-instance');

	if (!mainWindow) {
		return;
	};

	if (!is.macos) {
		deeplinkingUrl = Util.canonicalDeepLink(argv.find(arg => arg.startsWith(`${protocol}://`)));
	};

	if (deeplinkingUrl) {
		Util.send(mainWindow, 'route', Util.getRouteFromUrl(deeplinkingUrl));
	};

	if (mainWindow.isMinimized()) {
		mainWindow.restore();
	};
	if (!mainWindow.isVisible()) {
		mainWindow.show();
	};

	mainWindow.focus();

	// Ensure focus is properly stolen on macOS
	if (is.macos) {
		app.focus({ steal: true });
	};
});

app.on('will-quit', () => {
	globalShortcut.unregisterAll();
	aiConnect.shutdown();
});

app.on('before-quit', (e) => {
	Util.log('info', 'before-quit, isRelaunching: ' + UpdateManager.isRelaunching);

	if (UpdateManager.isRelaunching) {
		// Let electron-updater handle the quit and relaunch — do not force exit
		return;
	};

	if ((app as any).isQuiting) {
		app.exit(0);
	} else {
		e.preventDefault();
		Api.exit(mainWindow, '', false, false);
	};
});

// Handle SIGINT (Ctrl+C) and SIGTERM gracefully instead of abrupt exit
const handleSignal = (signal: string) => {
	Util.log('info', `Received ${signal}`);

	if ((app as any).isQuiting) {
		app.exit(0);
	} else {
		Api.exit(mainWindow, signal, false, false);
	};
};

process.on('SIGINT', () => handleSignal('SIGINT'));
process.on('SIGTERM', () => handleSignal('SIGTERM'));

app.on('activate', () => {
	if (WindowManager.list.size && mainWindow) {
		mainWindow.show();
		mainWindow.focus();

		if (is.macos) {
			app.focus({ steal: true });
		};
	} else
	if (isReady) {
		createWindow();
	};
});

app.on('open-url', (e, url) => {
	e.preventDefault();

	deeplinkingUrl = Util.canonicalDeepLink(url);

	if (!mainWindow) {
		return;
	};

	Util.send(mainWindow, 'route', Util.getRouteFromUrl(url));

	if (mainWindow.isMinimized()) {
		mainWindow.restore();
	};

	if (!mainWindow.isVisible()) {
		mainWindow.show();
	};

	mainWindow.focus();

	if (is.macos) {
		app.focus({ steal: true });
	};
});
