import React, { FC, useState, useRef, useEffect, useCallback } from 'react';
import * as hs from 'history';
import * as Sentry from '@sentry/browser';
import raf from 'raf';
import { RouteComponentProps } from 'react-router';
import { Router, Route, Switch } from 'react-router-dom';
import { configure, reaction, comparer } from 'mobx';
import { Page, SelectionProvider, DragProvider, Toast, Preview as PreviewIndex, ListPopup, ListMenu, ListNotification, UpdateBanner, SidebarLeft, RecoveryStatus } from 'Component';
import { scheduleReaction, clearReactionQueue } from 'Lib/reactionScheduler';
import * as I from 'Interface';
import * as M from 'Model';
import Storage from 'Lib/storage';
import Animation from 'Lib/animation';
import { approvalSpaces } from 'Lib/linkApproval';
import Download from 'Lib/download';
import { powerState } from 'Lib/powerState';
import { membership } from 'Lib/membership';
import { closeTabSession } from 'Lib/aiConnect/session';
import { aiConnectTabActivated, startAiConnect, windowEnv } from 'Lib/aiConnect/startup';
import { aiLinkArrived, consumeAiLink, takeAiLink } from 'Lib/aiConnect/link';

configure({ enforceActions: 'never', reactionScheduler: (f) => scheduleReaction(f) });

import 'katex/dist/katex.min.css';
import 'prismjs/themes/prism.css';
import 'css/theme/dark/prism.css';
import 'react-virtualized/styles.css';
import 'swiper/css';
import 'react-pdf/dist/Page/AnnotationLayer.css';
import 'react-pdf/dist/Page/TextLayer.css';
import 'scss/common.scss';

const memoryHistory = hs.createMemoryHistory;
const history = (window as any).__anytypeHistory || memoryHistory();
(window as any).__anytypeHistory = history;
const electron = U.Common.getElectron();
const isPackaged = electron.isPackaged;

declare global {
	interface Window {
		isExtension: boolean;
		$: any;
		Electron: any;
		Anytype: any;

		isWebVersion: boolean;
		Config: any;
		AnytypeGlobalConfig: I.AppConfig;
	}
};

declare global {
};

if (!isPackaged) {
	window.Anytype = {
		Lib: {
			I,
			C,
			S,
			U,
			M,
			J,
			analytics,
			dispatcher,
			keyboard,
			Renderer,
			Preview,
			Storage,
			Animation,
			Onboarding,
			Survey,
			Encode, 
			Decode,
			translate,
			sidebar,
			Action,
		},
	};
};

/*
spy(event => {
	if (event.type == 'action') {
		console.log('[Mobx].event', event.name, event.arguments);
	};
});
enableLogging({
	predicate: () => true,
	action: true,
	reaction: true,
	transaction: true,
	compute: true,
});
*/


Sentry.init({
	release: electron.version.app,
	environment: isPackaged ? 'production' : 'development',
	dsn: SENTRY_DSN,
	maxBreadcrumbs: 20,
	beforeSend: (e: any) => {
		e.request.url = '';
		return e;
	},
	integrations: [
		new Sentry.Integrations.GlobalHandlers({
			onerror: true,
			onunhandledrejection: true,
		}),
	],
});

Sentry.setContext('info', {
	network: I.NetworkMode[S.Auth.networkConfig?.mode],
	isPackaged: isPackaged,
});

const RoutePage: FC<RouteComponentProps> = (props) => {

	return <Page {...props} isPopup={false} />;

};

const App: FC = () => {

	const [ isLoading, setIsLoading ] = useState(true);
	const nodeRef = useRef(null);
	const cancelSelectRef = useRef<() => void>(null);
	const isSelectCancelled = useRef(false);
	// Mirrors the state below: the RPC callback runs before React commits it, and Cancel must
	// already be refused in that window
	const isSelectDoneRef = useRef(false);
	const [ isSelectDone, setIsSelectDone ] = useState(false);

	const init = () => {
		const { version, arch, getGlobal, tabId } = electron;

		U.Perf.step('boot:init', 'boot:entry');

		U.Router.init(history);
		U.Smile.init();

		// Keep <html> class in sync with history even if React Router's subscription
		// gets desynced (e.g. after HMR module swaps). Without this, the tree can end
		// up on the wrong page after an HMR full-reload with the tab route restored.
		history.listen(() => {
			keyboard.setBodyClass();
			// An AI link waiting for an app page (cold start, account selection, PIN) opens here
			consumeAiLink();
		});

		if (window.isWebVersion) {
			import('./lib/web/routeSync').then(({ initRouteSync }) => initRouteSync(history, U.Router));
		}

		keyboard.init();
		registerIpcEvents();

		const startWithAddress = (address: string) => {
			console.log('[App] Init', address);

			U.Perf.step('boot:server', 'boot:init');

			// The helper requires this on the account-bootstrap RPCs. The main
			// process gave it to the helper on its stdin before it started serving,
			// so it is published by the time any address exists
			dispatcher.init(address, getGlobal('localApiSecret'));
			Renderer.send('getInitData', tabId()).then((data: any) => {
				U.Perf.step('boot:init-data', 'boot:init');
				onInit(data);
			});
		};

		// Windows are created in parallel with middleware startup: use the
		// address directly when the server is already up (also covers web
		// mode), otherwise await it from the main process
		const address = getGlobal('serverAddress');

		if (address) {
			startWithAddress(address);
		} else {
			// Rejection means the middleware failed to start — the main process
			// shows an error dialog in that case
			Renderer.send('getServerAddress').then(startWithAddress).catch((err: any) => {
				console.error('[App] Server failed to start:', err);
			});
		};

		console.log('[Process] os version:', version.system, 'arch:', arch);
		console.log('[App] version:', version.app, 'isPackaged', isPackaged);
	};

	const registerIpcEvents = () => {
		unregisterIpcEvents();

		Renderer.on('route', (e: any, route: string) => onRoute(route));
		Renderer.on('popup', onPopup);
		Renderer.on('update-not-available', onUpdateUnavailable);
		Renderer.on('update-downloaded', onUpdateDownloaded);
		Renderer.on('update-error', onUpdateError);
		Renderer.on('download-started', onDownloadStarted);
		Renderer.on('download-progress', onUpdateProgress);

		// Gateway file downloads: the middleware has no process behind them, so
		// the renderer owns their progress rows. Events are broadcast to every
		// tab; only the one holding the id has a row to update
		Renderer.on('file-download-progress', (e: any, data: any) => Download.onProgress(data));
		Renderer.on('file-download-done', (e: any, data: any) => Download.onDone(data));
		Renderer.on('spellcheck', onSpellcheck);
		Renderer.on('pin-set', () => S.Common.pinInit());
		Renderer.on('pin-remove', () => S.Common.pinInit());
		Renderer.on('pin-unlocked', () => {
			const wasPinChecked = keyboard.isPinChecked;

			keyboard.isPinChecked = true;

			if (wasPinChecked) {
				return;
			};

			const { redirect } = S.Common;
			const { account } = S.Auth;

			if (account) {
				redirect ? U.Router.go(redirect, {}) : U.Space.openDashboard();
			};

			S.Common.redirectSet('');
		});
		Renderer.on('link-approval-decision', onLinkApprovalDecision);
		Renderer.on('enter-full-screen', () => S.Common.fullscreenSet(true));
		Renderer.on('leave-full-screen', () => S.Common.fullscreenSet(false));
		Renderer.on('config', (e: any, config: any) => S.Common.configSet(config, true));
		Renderer.on('logout', () => S.Auth.logout(false, false));
		Renderer.on('data-path', (e: any, p: string) => S.Common.dataPathSet(p));
		Renderer.on('close-session', onCloseSession);
		Renderer.on('set-pinned', (e: any, v: boolean) => S.Common.isPinnedSet(v));
		Renderer.on('set-single-tab', (e: any, v: boolean) => {
			S.Common.singleTabSet(v);
			keyboard.setBodyClass();
		});
		Renderer.on('notification-callback', onNotificationCallback);
		Renderer.on('payload-broadcast', onPayloadBroadcast);
		Renderer.on('set-active-tab', (e: any, id: string) => {
			const isActive = id === S.Common.tabId;

			S.Common.isActiveTabSet(isActive);

			if (isActive) {
				U.Data.updateTabsDimmer();
				// AI apps: a check main refused while this tab was in the background runs now
				aiConnectTabActivated();
			};
		});

		Renderer.on('shutdownStart', () => {
			setIsLoading(true);
			Storage.delete('menuSearchText');
		});

		Renderer.on('zoom', () => {
			sidebar.resizePage(false, null, null, false);
			sidebar.resizePage(true, null, null, false);
		});

		Renderer.on('native-theme', (e: any, isDark: boolean) => {
			S.Common.nativeThemeSet(isDark);
			S.Common.themeSet(S.Common.theme);
		});

		Renderer.on('set-theme', (e: any, theme: string) => {
			S.Common.themeSet(theme);
		});

		Renderer.on('window-chrome', (e: any, state: I.WindowChrome) => {
			S.Common.windowChromeSet(state);
			S.Common.themeSet(S.Common.theme);
		});

		Renderer.on('set-hide-sidebar', (e: any, v: boolean) => {
			S.Common.hideSidebarSet(v);
			sidebar.init(false);
		});

		// every tab publishes its own typing, so the setting has to reach all of them
		Renderer.on('set-send-typing', (e: any, v: boolean) => {
			S.Common.sendTypingSet(v);
		});

		Renderer.on('pin-check', () => {
			if (!S.Common.pin) {
				return;
			};

			S.Common.redirectSet(U.Router.getRoute());
			keyboard.setPinChecked(false);
			U.Router.go('/auth/pin-check', {});
		});

		Renderer.on('reload', () => {
			Renderer.send('reload', U.Router.getRoute());
		});

		Renderer.on('power-event', (e: any, state: string, seq: number) => {
			powerState.onEvent(state, seq, 'live');

			if (state == 'resume') {
				membership.trigger('resume');
			};
		});

		Renderer.on('tab-show-tooltip', (e: any, data: any) => U.Common.tabTooltipShow(data));
		Renderer.on('tab-hide-tooltip', () => U.Common.tabTooltipHide());
		Renderer.on('analytics', (e: any, code: string, data?: any) => analytics.event(code, data));
	};
	
	const unregisterIpcEvents = () => {
		Renderer.remove('init');
		Renderer.remove('route');
		Renderer.remove('popup');
		Renderer.remove('update-not-available');
		Renderer.remove('update-downloaded');
		Renderer.remove('update-error');
		Renderer.remove('download-started');
		Renderer.remove('download-progress');
		Renderer.remove('file-download-progress');
		Renderer.remove('file-download-done');
		Renderer.remove('spellcheck');
		Renderer.remove('pin-set');
		Renderer.remove('pin-remove');
		Renderer.remove('pin-unlocked');
		Renderer.remove('enter-full-screen');
		Renderer.remove('leave-full-screen');
		Renderer.remove('config');
		Renderer.remove('logout');
		Renderer.remove('data-path');
		Renderer.remove('will-close-window');
		Renderer.remove('shutdownStart');
		Renderer.remove('zoom');
		Renderer.remove('native-theme');
		Renderer.remove('window-chrome');
		Renderer.remove('set-pinned');
		Renderer.remove('pin-check');
		Renderer.remove('reload');
		Renderer.remove('power-event');
		Renderer.remove('tab-show-tooltip');
		Renderer.remove('tab-hide-tooltip');
		Renderer.remove('set-active-tab');
		Renderer.remove('analytics');
	};

	const onInit = (data: any) => {
		data = data || {};

		const { id, dataPath, config, isDark, languages, isPinChecked, isPinned, css, isSingleTab, activeTabId } = data;
		const body = document.body;
		const node = nodeRef.current;
		const bubbleLoader = U.Dom.get('bubble-loader');
		const rootLoader = U.Dom.select('#root-loader', node);
		const anim = U.Dom.select('.anim', rootLoader);
		const accountId = Storage.get('accountId');
		const redirect = Storage.get('redirect');
		const tabId = electron.tabId();

		// Validate tab route — don't restore blank/void/auth routes
		let route = String(data.route || redirect || '');

		// An AI link is never restored as a route: it waits as its catalog id until an app page shows. Main hands a
		// cold link over on its own (`aiLink`), next to the tab's own route (A8)
		if (takeAiLink(route)) {
			route = '';
		};
		if (typeof data.aiLink == 'string') {
			aiLinkArrived(data.aiLink);
		};

		if (route) {
			const rp = U.Router.getParam(route);
			if (
				(rp.page == 'auth') ||
				((rp.page == 'main') && [ 'blank', 'void' ].includes(rp.action))
			) {
				route = '';
			};
		};

		// Resolve the system theme before themeSet updates CSS and the native background.
		S.Common.nativeThemeSet(isDark);
		S.Common.windowChromeSet(electron.getWindowChrome?.());

		if (config) {
			S.Common.configSet(config, true);
			S.Common.themeSet(config.theme);
		};

		S.Common.languagesSet(languages);
		S.Common.dataPathSet(dataPath);
		S.Common.windowIdSet(id);
		S.Common.tabIdSet(tabId);
		S.Common.isActiveTabSet(activeTabId === tabId);
		S.Common.setLeftSidebarState('vault', '');
		S.Common.isPinnedSet(isPinned || false);
		S.Common.singleTabSet(isSingleTab);

		// One-time unsafe data location popup: gate on active tab (onInit runs per tab), delay past the boot loader
		if (S.Common.isActiveTab) {
			window.setTimeout(() => Action.vaultLocationWarningOnStart(), 3000);
		};

		U.Data.updateTabsDimmer();

		Action.checkDefaultSpellingLang();
		keyboard.setBodyClass();

		sidebar.init(false);
		analytics.init();

		U.Perf.step('boot:stores', 'boot:init-data');

		const lastAppVersion = Storage.get('lastAppVersion');
		const currentAppVersion = electron.version?.app;

		if (lastAppVersion && currentAppVersion && (lastAppVersion !== currentAppVersion)) {
			analytics.event('UpgradeVersion');
		};

		if (currentAppVersion) {
			Storage.set('lastAppVersion', currentAppVersion);
		};

		if (redirect) {
			Storage.delete('redirect');
		};

		if (css && !config.disableCss) {
			U.Dom.injectCss('anytype-custom-css', css);
		};

		U.Dom.addClass(body, 'over');

		let measured = false;
		const hide = () => {
			if (!measured) {
				measured = true;
				U.Perf.step('boot:ready', 'boot:entry');
			};

			// React owns #root-loader, so it must do the removal: detaching it here and letting the
			// state update commit afterwards makes React remove a node that is no longer its
			// child, which throws in the commit phase and takes the whole app to the error
			// boundary. Unmounting also stops the status block's observer and timer
			setIsLoading(false);

			bubbleLoader?.remove();
			U.Dom.removeClass(body, 'over');
		};
		const routeParam = { replace: true, onRouteChange: hide };

		// Cancel on the start-up loader: the logout calls AccountStop, which makes the pending
		// AccountSelect return, and the auth landing replaces the loader, the same path the setup
		// page's Back button takes
		cancelSelectRef.current = () => {
			if (isSelectCancelled.current || isSelectDoneRef.current) {
				return;
			};

			isSelectCancelled.current = true;
			S.Auth.logout(true, false);
			U.Router.go('/auth/select', routeParam);
		};

		const cb = () => {
			const t = 300;

			if (bubbleLoader) {
				U.Dom.css(bubbleLoader, { transitionDuration: `${t}ms` });
				U.Dom.addClass(bubbleLoader, 'inflate');
			};
			if (anim) {
				U.Dom.css(anim, { transitionDuration: `${t}ms` });
			};

			window.setTimeout(() => {
				raf(() => U.Dom.removeClass(anim, 'from'));
				window.setTimeout(() => {
					U.Dom.addClass(anim, 'to');

					window.setTimeout(() => {
						if (rootLoader) U.Dom.css(rootLoader, { opacity: '0' });
						window.setTimeout(() => hide(), t);
					}, 0);
				}, t * 5);
			}, t * 3);
		};

		const onObtainToken = (token: string) => {
			if (!token) {
				S.Common.redirectSet(route);
				U.Router.go('/auth/setup/init', routeParam);
				return;
			};

			const { dataPath } = S.Common;
			const { networkConfig } = S.Auth;
			const { mode, path: networkPath, preferYamux } = networkConfig;
			const param = route ? U.Router.getParam(route) : {};
			const spaceId = param.spaceId || data.spaceId || Storage.getAccountKey('spaceId', false, accountId) || '';

			S.Auth.tokenSet(token);
			C.AccountSelect(accountId, dataPath, mode, networkPath, preferYamux, spaceId, (message: any) => {
				// A logout from here on would strand the boot that is already under way; the rest
				// of the run stays visible in the vault's progress block
				isSelectDoneRef.current = true;
				setIsSelectDone(true);

				if (isSelectCancelled.current) {
					return;
				};

				if (message.error.code) {
					console.error('[App.onInit]:', message.error.description);
					S.Common.redirectSet(route);
					U.Router.go('/auth/setup/init', routeParam);
					return;
				};

				const { account } = message;

				if (!account) {
					console.error('[App.onInit]: Account not found');
					S.Common.redirectSet(route);
					U.Router.go('/auth/setup/init', routeParam);
					return;
				};

				U.Perf.step('boot:account', 'boot:init');

				keyboard.setPinChecked(isPinChecked);
				S.Auth.accountSet(account);
				S.Common.redirectSet(route);
				S.Common.configSet(account.config, false);

				U.Data.onInfo(account.info);
				S.Common.spaceSet('');

				// The quick search panel boots spaceless: global search is cross-space by
				// design and results open in the main window, so WorkspaceOpen, the
				// per-space subscriptions and the chat/notification side loads would only
				// pay for UI this window never renders
				if ((param.page == 'main') && (param.action == 'quickSearch')) {
					U.Data.onAuthQuickSearch(route, routeParam);
					return;
				};

				U.Data.onAuthOnce();

				if (spaceId) {
					U.Router.switchSpace(spaceId, route, false, routeParam, true);
				} else {
					U.Data.onAuthWithoutSpace(routeParam);
				};
			});
		};

		if (!accountId) {
			U.Router.go('/auth/select', { replace: true, onRouteChange: cb });
			return;
		};

		Renderer.send('getTab', tabId).then((tab: any) => {
			if (tab && tab.token) {
				onObtainToken(tab.token);
			} else {
				Renderer.send('keytarGet', accountId).then((phrase: string) => {
					// If phrase is null/empty (can happen on Windows after sleep/reboot when
					// Credential Manager fails), redirect to login
					if (!phrase) {
						console.warn('[App] Failed to retrieve phrase from keychain, redirecting to login');
						S.Common.redirectSet(route);
						U.Router.go('/auth/setup/init', routeParam);
						return;
					};

					U.Data.createSession(phrase, '', '', (message: any) => {
						if (message.error.code) {
							S.Common.redirectSet(route);
							U.Router.go('/auth/setup/init', routeParam);
							return;
						};

						onObtainToken(message.token);
					});
				}).catch((err: any) => {
					console.error('[App] Error retrieving phrase from keychain:', err);
					S.Common.redirectSet(route);
					U.Router.go('/auth/setup/init', routeParam);
				});
			};
		});
	};

	const onCloseSession = (e: any, tabId: string) => {
		const currentTabId = electron.tabId();

		clearReactionQueue();
		// A key minted for an AI app and not delivered yet is revoked first, while this session still can (bounded)
		closeTabSession(tabId, currentTabId);
	};

	const onNotificationCallback = (e: any, cmd: string, payload: any) => {
		switch (cmd) {
			case 'openChat': {
				U.Object.openRoute(payload);
				analytics.event('OpenChatFromNotification');
				break;
			};
		};
	};

	const onPayloadBroadcast = (e: any, payload: any) => {
		switch (payload.type) {
			case 'openObject': {
				const { object } = payload;

				U.Object.openAuto(object);
				analytics.createObject(object.type, object.layout, analytics.route.webclipper, 0);
				break;
			};

			case 'analyticsEvent': {
				const { code, param } = payload;

				analytics.event(code, param);
				break;
			};
		};
	};

	const onPopup = (e: any, id: string, param: any, close?: boolean) => {
		if (J.Constant.popupPinIds.includes(id) && !keyboard.isPinChecked) {
			return;
		};

		param = param || {};
		param.data = param.data || {};
		param.data.rootId = keyboard.getRootId();

		if (close) {
			S.Popup.closeAll();
		};

		window.setTimeout(() => S.Popup.open(id, param), S.Popup.getTimeout());
	};

	const onUpdateDownloaded = (e: any, info: any) => {
		console.log('[App.onUpdateDownloaded]', info);
		S.Common.updateVersionSet(info?.version);
		S.Progress.delete(I.ProgressType.Update);
	};

	const onUpdateUnavailable = (e: any, auto: boolean) => {
		if (auto) {
			return;
		};

		S.Popup.open('confirm', {
			data: {
				iconParam: { name: 'popup/header/updated', color: 'lime' },
				title: translate('popupConfirmUpdateDoneTitle'),
				text: U.String.sprintf(translate('popupConfirmUpdateDoneText'), electron.version.app),
				textConfirm: translate('popupConfirmUpdateDoneOk'),
				colorConfirm: 'blank',
				canCancel: false,
			},
		});
	};

	const onDownloadStarted = () => {
		analytics.event('StartUpgradeDownload');
	};

	const onUpdateError = (e: any, err: string, auto: boolean, isDownloading: boolean) => {
		console.error(err);
		S.Common.updateVersionSet('');
		S.Progress.delete(I.ProgressType.Update);

		if (auto) {
			return;
		};

		S.Popup.open('confirm', {
			data: {
				iconParam: { name: 'popup/header/error', color: 'orange' },
				title: translate('popupConfirmUpdateErrorTitle'),
				text: U.String.sprintf(translate('popupConfirmUpdateErrorText'), J.Error[err] || err),
				textConfirm: translate('commonRetry'),
				textCancel: translate('commonLater'),
				onConfirm: () => {
					Renderer.send('updateDownload');
				},
				onCancel: () => {
					Renderer.send('updateCancel');
				},
			},
		});

		analytics.event('UpgradeVersionError', { type: isDownloading ? 'Download' : 'CheckFailed' });
	};

	const onUpdateProgress = (e: any, progress: any) => {
		S.Progress.update({ 
			id: I.ProgressType.Update,
			type: I.ProgressType.Update,
			current: progress.transferred, 
			total: progress.total,
		});
	};

	const onRoute = (route: string) => {
		// An AI link opens AI apps in one step from inside the app, or waits for an app page (never a redirect)
		if (takeAiLink(route)) {
			return;
		};

		if (keyboard.isMain()) {
			U.Router.go(route, {});
		} else {
			S.Common.redirectSet(route);
		};
	};

	/**
	 * The approval window has no session of its own, so main relays the user's Allow/Deny here:
	 * only a full-scope session may answer a pairing request. The code comes back to this session
	 * alone and is handed to main, which shows it in the window.
	 */
	const onLinkApprovalDecision = (e: any, param: any) => {
		const { processPath, origin, allow, grant } = param || {};

		C.AccountLocalLinkApproveChallenge(processPath, origin, allow, grant, (message: any) => {
			Renderer.send('linkApprovalResult', {
				processPath,
				origin,
				challenge: message.challenge || '',
				error: message.error && message.error.code ? message.error : null,
			});
		});
	};

	const onSpellcheck = (e: any, misspelledWord: string, dictionarySuggestions: string[], x: number, y: number, rect: any) => {
		U.Menu.spellcheck(misspelledWord, dictionarySuggestions, x, y, rect);
	};

	useEffect(() => {
		init();
		const disposeApprovalSpaces = reaction(
			() => approvalSpaces(U.Menu.getVaultItems(), S.Auth.account?.info?.techSpaceId || ''),
			spaces => Renderer.send('linkApprovalSpaces', { spaces }),
			{ equals: comparer.structural },
		);
		// AI apps: self-heal on account / Local API changes, and the discovery nudge (desktop only)
		const disposeAiConnect = startAiConnect({ ...windowEnv(), notify: item => S.Notification.add(new M.Notification(item)) });

		return () => {
			disposeApprovalSpaces();
			disposeAiConnect();
			unregisterIpcEvents();
		};
	}, []);

	const sidebarLeftRef = useCallback(ref => S.Common.refSet('sidebarLeft', ref), []);
	
	return (
		<Router history={history}>
			<div id="appContainer" ref={nodeRef}>
					{isLoading ? (
						<div id="root-loader" className="loaderWrapper">
							<div className="inner">
								<div className="logo anim from" />
								<div className="version anim from">{electron.version.app}</div>
							</div>

							<RecoveryStatus delay={J.Constant.delay.recoveryStatus} withLogo={true} onCancel={isSelectDone ? undefined : () => cancelSelectRef.current?.()} />
						</div>
					) : ''}

					<div id="dragPanel" />
					<div id="tooltipContainer" />

					<PreviewIndex />
					<Toast />
					<ListNotification key="listNotification" />

					<SelectionProvider ref={ref => S.Common.refSet('selectionProvider', ref)}>
						<DragProvider ref={ref => S.Common.refSet('dragProvider', ref)}>
							<SidebarLeft ref={sidebarLeftRef} />
							<UpdateBanner />
							<ListPopup />
							<ListMenu />

							<Switch>
								{J.Route.map((path: string, i: number) => (
									<Route path={path} exact={true} key={i} component={RoutePage} />
								))}
							</Switch>
						</DragProvider>
					</SelectionProvider>
			</div>
		</Router>
	);

};

export default App;
