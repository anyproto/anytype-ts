import { history as historyPopup } from 'Lib/history';
import * as I from 'Interface';
import * as Sentry from '@sentry/browser';
import Storage from 'Lib/storage';
import { focus } from 'Lib/focus';
import { membership } from 'Lib/membership';
import { getResizeDecision } from 'Lib/sidebar';

class Keyboard {

	mouse: any = {
		page: { x: 0, y: 0 },
		client: { x: 0, y: 0 },
	};
	timeoutSidebarHide = 0;
	timeoutQuickSearchPopup = 0;
	source: any = null;
	selection: any = null;
	shortcuts: any = {};

	private _handlers: { [key: string]: (e: any) => void } = {};
	
	isDragging = false;
	isResizing = false;
	isFocused = false;
	isPreviewDisabled = false;
	isMouseDisabled = false;
	isNavigationDisabled = false;
	isPinChecked = false;
	isBlurDisabled = false;
	isCloseDisabled = false;
	isContextDisabled = false;
	isContextCloseDisabled = false;
	isContextOpenDisabled = false;
	isPasteDisabled = false;
	isSelectionDisabled = false;
	isSelectionClearDisabled = false;
	isComposition = false;
	isCommonDropDisabled = false;
	isShortcutEditing = false;
	isShiftPressed = false;

	// Window width at the last resize check: only a narrower window may collapse the vault
	windowWidth = 0;

	/**
	 * Initializes keyboard event listeners and shortcuts.
	 */
	init () {
		this.unbind();
		this.initShortcuts();
		this.onResize();

		S.Common.isOnlineSet(navigator.onLine);

		this._handlers.keydown = (e: any) => this.onKeyDown(e);
		this._handlers.keyup = (e: any) => this.onKeyUp(e);
		this._handlers.mousedown = (e: any) => this.onMouseDown(e);
		this._handlers.scroll = () => this.onScroll();
		this._handlers.mousemove = (e: any) => this.onMouseMove(e);
		this._handlers.resize = () => this.onResize();
		this._handlers.online = () => {
			S.Common.isOnlineSet(navigator.onLine);

			if (navigator.onLine) {
				// Any resource still unknown, STALE or failed, not only an empty catalog
				membership.trigger('online');
				Action.processPendingMembers();
			} else {
				membership.pause();
			};
		};
		
		this._handlers.offline = this._handlers.online;
		this._handlers.focus = () => {
			S.Common.windowIsFocusedSet(true);
			membership.trigger('focus');

			// Restore editor focus when window regains focus with a from-block menu open
			// (e.g., OS keyboard layout popup on Linux temporarily steals focus)
			if (S.Menu.isOpenList([ 'blockAdd', 'blockMention', 'blockEmoji' ])) {
				focus.apply();
			};

			// Check if PIN timeout has elapsed since last activity
			const { pin, pinTime } = S.Common;
			if (pin && pinTime) {
				Renderer.send('checkPinTimeout', pinTime);
			};

			this.initPinCheck();
		};

		this._handlers.blur = () => {
			Preview.tooltipHide(true);
			Preview.previewHide(true);

			S.Common.windowIsFocusedSet(false);
			membership.pause();
			S.Menu.closeAll([ 'blockContext' ]);
			S.Common.getRef('dragProvider')?.clearStyle();

			// Window blur aborts any in-flight IME composition, but the compositionend event can get
			// lost (Alt+Tab, switching windows/tabs), leaving the flag stuck and swallowing keys
			this.setComposition(false);

			// Modifier keyups can be lost while the window is unfocused — reset the tracked state
			this.isShiftPressed = false;
		};

		// Track the physical Shift key in capture phase, before any handler can stop propagation
		this._handlers.shiftTracker = (e: any) => this.trackShift(e);
		U.Dom.addEvent(window, 'keydown', this._handlers.shiftTracker, true);
		U.Dom.addEvent(window, 'keyup', this._handlers.shiftTracker, true);

		U.Dom.addEvents(window, [
			[ 'keydown', this._handlers.keydown ],
			[ 'keyup', this._handlers.keyup ],
			[ 'mousedown', this._handlers.mousedown ],
			[ 'scroll', this._handlers.scroll ],
			[ 'mousemove', this._handlers.mousemove ],
			[ 'resize', this._handlers.resize ],
			[ 'online', this._handlers.online ],
			[ 'offline', this._handlers.offline ],
			[ 'focus', this._handlers.focus ],
			[ 'blur', this._handlers.blur ],
		]);

		U.Dom.removeEvent(document, 'copy', this.onCopyEvent);
		U.Dom.addEvent(document, 'copy', this.onCopyEvent);

		Renderer.remove('commandGlobal');
		Renderer.on('commandGlobal', (e: any, cmd: string, arg: any) => this.onCommand(cmd, arg));

		Renderer.remove('analyticsEvent');
		Renderer.on('analyticsEvent', (e: any, code: string, data: any) => analytics.event(code, data));

		this.onResize();
	};

	onResize () {
		const container = U.Dom.getPageContainer(false);

		// Nothing to measure before the page renders; the first real measurement counts as a narrowing
		if (!container) {
			return;
		};

		const data = sidebar.getData(I.SidebarPanel.Left, false);
		const windowWidth = window.innerWidth;
		const { close, open } = getResizeDecision({
			windowWidth,
			prevWindowWidth: this.windowWidth,
			containerWidth: container.clientWidth,
			leftClosed: data.isClosed,
			leftSavedClosed: data.savedClosed,
			leftWidth: data.width,
			threshold: J.Size.sidebar.left.threshold.close,
			hideSidebar: S.Common.hideSidebar,
		});

		this.windowWidth = windowWidth;

		if (close) {
			sidebar.leftPanelClose(false, false);
		} else
		if (open) {
			sidebar.leftPanelOpen(data.width, false, false);
		};
	};

	/**
	 * Initializes keyboard shortcuts from configuration.
	 */
	initShortcuts () {
		this.shortcuts = J.Shortcut.getItems();
	};
	
	/**
	 * Strips zero-width space characters from native browser copy events.
	 */
	onCopyEvent = (e: ClipboardEvent) => {
		if (e.defaultPrevented) {
			return;
		};

		// Skip if the copy originates from a Lexical editor — it handles its own clipboard
		const target = e.target as HTMLElement;
		if (target?.closest?.('[data-lexical-editor]')) {
			return;
		};

		const selection = window.getSelection();
		if (!selection || selection.isCollapsed) {
			return;
		};

		const text = selection.toString();
		const hasZws = text.includes('\u200B');

		const range = selection.getRangeAt(0);
		const div = document.createElement('div');
		div.appendChild(range.cloneContents());

		const html = div.innerHTML;
		const hasMarkup = /markup(bold|italic|strike|underline|code)/i.test(html);

		if (!hasZws && !hasMarkup) {
			return;
		};

		e.preventDefault();

		e.clipboardData.setData('text/plain', text.replace(/\u200B/g, ''));
		e.clipboardData.setData('text/html', Mark.toStandardHtml(html.replace(/\u200B/g, '')));
	};

	/**
	 * Unbinds all keyboard event listeners.
	 */
	unbind () {
		const events: [string, EventListenerOrEventListenerObject][] = [
			'keyup',
			'keydown',
			'mousedown',
			'scroll',
			'mousemove',
			'blur',
			'focus',
			'online',
			'offline',
			'resize',
		].filter(event => this._handlers[event]).map(event => [ event, this._handlers[event] ]);

		U.Dom.removeEvents(window, events);

		if (this._handlers.shiftTracker) {
			U.Dom.removeEvent(window, 'keydown', this._handlers.shiftTracker, true);
			U.Dom.removeEvent(window, 'keyup', this._handlers.shiftTracker, true);
		};

		this._handlers = {};
		U.Dom.removeEvent(document, 'copy', this.onCopyEvent);
	};

	/**
	 * Handles scroll events to hide tooltips.
	 */
	onScroll () {
		Preview.tooltipHide(false);
	};

	/**
	 * Handles mouse down events for navigation and focus management.
	 * @param {any} e - The mouse event.
	 */
	onMouseDown (e: any) {
		const { focused } = focus.state;
		const target = e.target as HTMLElement;
		const isPopup = this.isPopup();

		// Mouse back
		if ((e.buttons & 8) && !this.isNavigationDisabled) {
			e.preventDefault();
			this.onBack(isPopup);
		};

		// Mouse forward
		if ((e.buttons & 16) && !this.isNavigationDisabled) {
			e.preventDefault();
			this.onForward(isPopup);
		};

		// Remove isFocusable from focused block
		if (!target.closest(`#block-${U.Common.esc(focused)}`)) {
			const focusable = U.Dom.select(`.focusable.c${U.Common.esc(focused)}`);
			U.Dom.removeClass(focusable, 'isFocused');
		};
	};

	/**
	 * Handles mouse move events for pin checking and mouse state.
	 * @param {any} e - The mouse event.
	 */
	onMouseMove (e: any) {
		this.initPinCheck();
		this.disableMouse(false);

		this.mouse = {
			page: { x: e.pageX, y: e.pageY },
			client: { x: e.clientX, y: e.clientY },
		};

		sidebar.onMouseMove();
	};
	
	/**
	 * Handles key down events for shortcuts and navigation.
	 * @param {any} e - The keyboard event.
	 */
	onKeyDown (e: any) {
		const { config, theme, pin } = S.Common;
		const zoom = Number(config.zoom) || 0;
		const isPopup = this.isPopup();
		const cmd = this.cmdKey();
		const isMain = this.isMain();
		const canWrite = U.Space.canMyParticipantWrite();
		const canModerate = U.Space.canMyParticipantModerate();
		const selection = S.Common.getRef('selectionProvider');
		const rootId = this.getRootId();
		const object = S.Detail.get(rootId, rootId);
		const space = U.Space.getSpaceview();
		const data = sidebar.getData(I.SidebarPanel.Right, isPopup);
		const route = analytics.route.shortcut;
		const electron = U.Common.getElectron();
		const selectedBlockIds = selection?.get(I.SelectType.Block) || [];
		const selectedRecordIds = selection?.get(I.SelectType.Record) || [];

		if (this.isMainEditor()) {
			this.shortcut('tableOfContents', e, () => {
				e.preventDefault();

				sidebar.rightPanelToggle(isPopup, { page: 'object/tableOfContents', rootId });
				analytics.event('ScreenTableOfContents');
			});
		};

		// Navigation
		if (!this.isNavigationDisabled) {
			this.shortcut('back', e, () => this.onBack(isPopup));
			this.shortcut('forward', e, () => this.onForward(isPopup));
		};

		// Close popups and menus
		this.shortcut('escape', e, () => {
			e.preventDefault();

			if (S.Menu.isOpen()) {
				S.Menu.closeLast();
			} else 
			if (S.Popup.isOpen()) {
				let canClose = true;

				if (this.isPopup()) {
					if (U.Dom.getSelectionRange()) {
						U.Dom.clearSelection();
						canClose = false;
					} else
					if (selectedBlockIds.length || selectedRecordIds.length) {
						selection.clear();
						canClose = false;
					};
				};

				if (canClose) {
					const last = S.Popup.getLast();
					if (last && !last.param.preventCloseByEscape) {
						S.Popup.close(last.id);
					};
				};
			} else 
			if (selectedBlockIds.length || selectedRecordIds.length) {
				selection.clear();
			} else
			if (electron.isFullScreen()) {
				Renderer.send('toggleFullScreen');
			} else
			if (!data.isClosed) {
				sidebar.rightPanelClose(isPopup, true);
			} else
			if (!this.isFocused) {
				if (this.isMainSettings()) {
					U.Space.openDashboard({ replace: false });
				} else 
				if (!this.isAuth() && !S.Menu.isAnimating() && !S.Popup.isAnimating()) {
					this.onBack(isPopup);
				};
			};
			
			Preview.previewHide(false);
		});

		// Switch dark/light mode
		this.shortcut('theme', e, () => Action.themeSet(!theme ? 'dark' : ''));

		// Show/Hide menu bar on Windows
		if (U.Common.isPlatformWindows()) {
			this.shortcut('systemMenu', e, () => Renderer.send('setMenuBarVisibility', !config.showMenuBar)) ;
		};

		if (isMain) {

			// Print
			this.shortcut('print', e, () => {
				e.preventDefault();
				this.onPrint(route);
			});

			// Navigation search
			this.shortcut('search', e, () => {
				if (S.Popup.isOpen('search') || (pin && !this.isPinChecked)) {
					return;
				};

				this.onSearchPopup(route);
			});

			// Global (cross-space) search: Cmd+K widened by Shift. Raw combo on purpose -
			// the named cmd+shift+k belongs to textLink, which owns the key while a text
			// or block selection is active; without a selection it falls through to search
			this.shortcut(`${cmd}+shift+k`, e, () => {
				if (pin && !this.isPinChecked) {
					return;
				};

				const openGlobal = () => this.onSearchPopup(route, { data: { isGlobal: true } });

				// The open popup owns the combo - it toggles its space scope token in
				// place (object pickers ignore it, leaving the combo inert)
				if (S.Popup.isOpen('search')) {
					return;
				};

				// The combo doubles as "insert link" - yield it to whoever consumes it:
				// any editable with a real text selection (editor and chat bind the link
				// action on selections only), and the comment editor, which binds it even
				// at a collapsed caret. A collapsed caret elsewhere falls through here
				const ae = document.activeElement as HTMLElement;
				const tag = String(ae?.tagName || '').toLowerCase();

				let ownsCombo = false;

				if ([ 'input', 'textarea' ].includes(tag)) {
					const input = ae as HTMLInputElement;
					ownsCombo = input.selectionStart !== input.selectionEnd;
				} else
				if (ae?.isContentEditable) {
					const sel = window.getSelection();
					ownsCombo = Boolean(sel && !sel.isCollapsed) || Boolean(ae.closest('.commentEditorWrap'));
				};

				if (ownsCombo || selectedBlockIds.length) {
					return;
				};

				e.preventDefault();
				openGlobal();
			});

			// Navigation links
			this.shortcut('navigation', e, () => {
				e.preventDefault();
				U.Object.openAuto({ id: this.getRootId(), layout: I.ObjectLayout.Navigation });
			});

			// Graph
			this.shortcut('graph', e, () => {
				e.preventDefault();
				U.Object.openAuto({ id: this.getRootId(), layout: I.ObjectLayout.Graph });
			});

			// Archive
			this.shortcut('bin', e, () => {
				e.preventDefault();
				U.Object.openAuto({ layout: I.ObjectLayout.Archive });
			});

			// Go to dashboard
			this.shortcut('home', e, () => {
				if (S.Auth.account && !S.Popup.isOpen('search')) {
					U.Space.openDashboard({ replace: false });
				};
			});

			// Settings
			this.shortcut('settings', e, () => {
				Action.openSettings('account', route);
			});

			// Relation panel
			this.shortcut('relation', e, () => {
				U.Dom.get('button-header-relation')?.click();
			});

			// Select type
			this.shortcut('selectType', e, () => {
				U.Dom.get('button-create-arrow')?.click();
			});

			// Lock the app
			this.shortcut('lock', e, () => {
				if (pin) {
					Renderer.send('pinCheck');
				};
			});

			// Object id
			this.shortcut(`${cmd}+shift+\\`, e, () => {
				S.Popup.open('confirm', {
					className: 'isWide isLeft',
					data: {
						text: `ID: ${this.getRootId()}`,
						textConfirm: translate('commonCopy'),
						textCancel: translate('commonClose'),
						canConfirm: true,
						canCancel: true,
						onConfirm: () => U.Common.copyToast('ID', this.getRootId()),
					}
				});
				analytics.event('ScreenObjectId');
			});

			// Copy page link
			this.shortcut('copyPageLink', e, () => {
				e.preventDefault();
				U.Object.copyLink(object, space, 'web', route);
			});

			// Copy deep link
			this.shortcut('copyDeepLink', e, () => {
				e.preventDefault();
				U.Object.copyLink(object, space, 'deeplink', route);
			});

			// Copy object link when nothing is selected
			this.shortcut(`${cmd}+c`, e, () => {
				const tag = (document.activeElement?.tagName || '').toLowerCase();
				if (['input', 'textarea'].includes(tag)) {
					return;
				};

				if (!this.checkSelection()) {
					e.preventDefault();
					U.Object.copyLink(object, space, 'web', route);
				};
			});

			// Settings
			this.shortcut('settingsSpace', e, () => {
				e.preventDefault();

				Action.openSettings('spaceIndex', route);
			});

			// Logout
			this.shortcut('logout', e, () => {
				e.preventDefault();

				S.Popup.open('logout', {});
			});

			// Left panel
			this.shortcut('toggleSidebar', e, () => {
				e.preventDefault();
				sidebar.leftPanelToggle(true, true);
			});

			// Widget panel
			this.shortcut('widget', e, () => {
				e.preventDefault();

				sidebar.leftPanelSubPageToggle('widget', true, true);
			});

			// Both panels
			this.shortcut('toggleSidebarAndWidgets', e, () => {
				e.preventDefault();

				sidebar.toggleBothPanels();
			});

			if (canWrite) {
				// Create new page
				if (!S.Popup.isOpen('search') && !this.isMainSet()) {
					this.shortcut('createObject', e, () => {
						e.preventDefault();
						this.pageCreate({}, route, [ I.ObjectFlag.SelectTemplate, I.ObjectFlag.DeleteEmpty ]);
					});
				};

				// Pin/Unpin
				if (canModerate) {
					this.shortcut('pin', e, () => {
						e.preventDefault();
						Action.toggleWidgetsForObject(rootId, analytics.route.header);
					});
				};

				// Lock/Unlock
				this.shortcut('pageLock', e, () => this.onToggleLock());

				// Search & Replace
				this.shortcut('replaceText', e, () => {
					e.preventDefault();
					this.onSearchText('', route, true);
				});

				// Move to bin
				this.shortcut('moveToBin', e, () => {
					e.preventDefault();

					Action[object.isArchived ? 'restore' : 'archive']([ rootId ], route);
				});
			};

			// Pin/Unpin Tab
			this.shortcut('pinTab', e, () => {
				e.preventDefault();

				const isPinned = S.Common.isPinned;
				Renderer.send(isPinned ? 'unpinTab' : 'pinTab', S.Common.tabId);
				analytics.event(isPinned ? 'UnpinTab' : 'PinTab');
			});

			// Switch space
			for (let i = 1; i <= 9; i++) {
				const id = Number(i) - 1;
				this.shortcut(`space${i}`, e, () => {
					const spaces = U.Menu.getVaultItems();
					const item = spaces[id];

					if (!item) {
						return;
					};

					if (S.Common.isPinned) {
						Renderer.send('openSpaceInTab', item.targetSpaceId, item.spaceType);
					} else
					if (item.targetSpaceId != S.Common.space) {
						U.Router.switchSpace(item.targetSpaceId, '', true, {}, false);
					} else {
						U.Space.openDashboard({ replace: false });
					};
				});
			};

			this.shortcut('createSpace', e, this.createSpace);
		};

		this.shortcut(`${cmd}+numpadAdd, ${cmd}+numpadSubtract`, e, pressed => {
			e.preventDefault();
			Renderer.send('setZoom', zoom + (pressed.endsWith('numpadAdd') ? 1 : -1));
		});

		this.initPinCheck();
	};

	/**
	 * Calls spaceCreate menu.
	 */
	createSpace () {
		const element = `#button-create-space`;

		let rect = null;
		let horizontal = I.MenuDirection.Left;
		let vertical = I.MenuDirection.Top;

		if (!U.Dom.select(element)) {
			const { ww, wh } = U.Dom.getWindowDimensions();

			rect = { x: ww / 2, y: wh / 2, width: 0, height: 0 };
			horizontal = I.MenuDirection.Center;
			vertical = I.MenuDirection.Center;
		};

		U.Menu.spaceCreate({
			element,
			rect,
			className: 'spaceCreate fixed',
			classNameWrap: 'fromSidebar',
			horizontal,
			vertical,
		}, analytics.route.shortcut);
	};

	/**
	 * Checks the current selection and updates state.
	 */
	checkSelection () {
		const range = U.Dom.getSelectionRange();
		const selection = S.Common.getRef('selectionProvider');
		const ids = selection?.get(I.SelectType.Block) || [];

		if ((range && !range.collapsed) || ids.length) {
			return true;
		};

		return false;
	};

	/**
	 * Creates a new page with the given details, route, and flags.
	 * @param {any} details - The page details.
	 * @param {string} route - The route for the new page.
	 * @param {I.ObjectFlag[]} flags - Flags for the new object.
	 * @param {function} [callBack] - Optional callback after creation.
	 */
	pageCreate (details: any, route: string, flags: I.ObjectFlag[], callBack?: (message: any) => void) {
		if (!this.isMain()) {
			return;
		};

		U.Object.create('', '', details, I.BlockPosition.Bottom, '', flags, route, message => {
			U.Object.openConfig(null, message.details);
			callBack?.(message);
		});
	};

	/**
	 * Handles key up events.
	 * @param {any} e - The keyboard event.
	 */
	onKeyUp (e: any) {
	};

	/**
	 * Handles back navigation.
	 */
	onBack (isPopup: boolean) {
		if (S.Auth.accountIsDeleted() || S.Auth.accountIsPending() || !this.checkBack(isPopup)) {
			return;
		};

		if (isPopup) {
			if (!historyPopup.checkBack()) {
				S.Popup.close('page');
			} else {
				historyPopup.goBack((match: any) => { 
					S.Popup.updateData('page', { matchPopup: match }); 
				});
			};
		} else {
			const { account } = S.Auth;
			const history = U.Router.history;
			const current = U.Router.getParam(history.location.pathname);
			const prev = history.entries[history.index - 1];

			if (account && !prev) {
				U.Space.openDashboard();
				return;
			};

			if (prev) {
				let route = U.Router.getParam(prev.pathname);

				let substituteIndex = -1;
				let substitute = '';
				// AI apps is opened as one entry by its own entry points (a link, Help, the nudge, a backlink): Back is
				// one ordinary step to where it was opened from, version history included
				const fromAiApps = (current.page == 'main') && (current.action == 'settings') && (current.id == 'aiApps');

				if (fromAiApps) {
					substituteIndex = -1;

					// A PIN round trip (… → AI apps → PIN → AI apps) is collapsed first: the PIN entry and the copy of
					// this page before it go, so Back reaches what was before and Forward this page (B4)
					const i = this.getAiAppsBackIndex();

					if (i < history.index - 1) {
						history.entries = [ ...history.entries.slice(0, i + 1), ...history.entries.slice(history.index) ];
						history.index = i + 1;
						history.length = history.entries.length;
					};
					route = U.Router.getParam(history.entries[history.index - 1]?.pathname);
				} else
				if (U.Router.isDoubleRedirect(route.page, route.action)) {
					substituteIndex = history.index - 2;
				} else
				if (U.Router.isTripleRedirect(route.page, route.action)) {
					substituteIndex = history.index - 3;
				};

				if (substituteIndex >= 0) {
					substitute = history.entries[substituteIndex]?.pathname;
				};

				if (!substitute && (route.page == 'auth') && (route.action == 'pin-check')) {
					return;
				};

				if (substitute) {
					history.entries = history.entries.slice(0, substituteIndex + 1);
					history.index = substituteIndex;
					
					U.Router.go(substitute, {});
					return;
				};

				if ((current.page == 'main') && (current.action == 'settings') && ([ 'index', 'account', 'spaceIndex', 'spaceShare' ].includes(current.id))) {
					U.Space.openDashboard({ replace: false });
				} else {
					history.goBack();
				};
			};
		};

		S.Menu.closeAll();
		this.restoreSource();
		this.closeTocSidebar(isPopup);
		analytics.event('HistoryBack');
	};

	/**
	 * Where Back from AI apps lands: the history entry before it, past a PIN round trip (… → AI apps → PIN → AI apps)
	 * and the copy of the page before the PIN. Reads the history only; onBack collapses it.
	 * @returns {number} The history index, -1 when there is none.
	 */
	getAiAppsBackIndex (): number {
		const history = U.Router.history;
		const isPin = (p: any) => (p.page == 'auth') && (p.action == 'pin-check');

		let i = history.index - 1;

		while ((i >= 0) && isPin(U.Router.getParam(history.entries[i].pathname))) {
			i--;
		};
		if ((i < history.index - 1) && (i >= 0) && (history.entries[i].pathname == history.location.pathname)) {
			i--;
		};
		return i;
	};

	/**
	 * Handles forward navigation.
	 */
	onForward (isPopup: boolean) {
		if (!this.checkForward(isPopup)) {
			return;
		};

		if (isPopup) {
			historyPopup.goForward((match: any) => {
				S.Popup.updateData('page', { matchPopup: match });
			});
		} else {
			U.Router.history.goForward();
		};

		S.Menu.closeAll();
		this.closeTocSidebar(isPopup);
		analytics.event('HistoryForward');
	};

	/**
	 * Checks if back navigation is possible.
	 * @returns {boolean} True if back is possible.
	 */
	checkBack (isPopup: boolean): boolean {
		if (isPopup) {
			return true;
		};

		const history = U.Router.history;
		if (!history) {
			return false;
		};

		const { account } = S.Auth;
		const prev = history.entries[history.index - 1];

		if (!prev) {
			return false;
		};

		const route = U.Router.getParam(prev.pathname);

		if ((route.page == 'auth') && (route.action == 'pin-check') && (history.index >= 3)) {
			return true;
		};

		if ([ 'index', 'auth' ].includes(route.page) && account) {
			return false;
		};

		if ((route.page == 'main') && !account) {
			return false;
		};

		if ((route.page == 'main') && (route.action == 'blank')) {
			const prev = history.entries[history.index - 2];
			const route = U.Router.getParam(prev?.pathname);

			if ([ 'index', 'auth' ].includes(route.page) && account) {
				return false;
			};
		};

		return true;
	};

	/**
	 * Checks if forward navigation is possible.
	 * @returns {boolean} True if forward is possible.
	 */
	checkForward (isPopup: boolean): boolean {
		let ret = true;
		if (isPopup) {
			ret = historyPopup.checkForward();
		} else {
			const history = U.Router.history;
			if (!history) {
				return false;
			};

			ret = history.index + 1 <= history.entries.length - 1;
		};
		return ret;
	};

	/**
	 * Handles global command events from the renderer.
	 * @param {string} cmd - The command name.
	 * @param {any} arg - The command argument.
	 */
	onCommand (cmd: string, arg: any) {
		if (!this.isMain() && [ 'search', 'print', 'quickSearchShow', 'aiConnect' ].includes(cmd) || this.isShortcutEditing) {
			return;
		};

		const rootId = this.getRootId();
		const electron = U.Common.getElectron();
		const logPath = electron.logPath();
		const tmpPath = electron.tmpPath();
		const route = analytics.route.menuSystem;
		const canUndo = !this.isFocused && this.isMainEditor();
		const isPopup = this.isPopup();

		switch (cmd) {
			case 'search': {
				this.onSearchText('', route);
				break;
			};

			// The quick search panel was re-shown - make sure its popup is up
			// (the very first open is handled by the quick search page mount)
			case 'quickSearchShow': {
				this.onQuickSearchPopup();
				break;
			};

			case 'shortcut': {
				this.onShortcut();
				analytics.event('MenuHelpShortcut', { route: route });
				break;
			};

			case 'print': {
				this.onPrint(route);
				break;
			};

			case 'tech': {
				this.onTechInfo();
				break;
			};

			case 'gallery':
			case 'terms':
			case 'tutorial':
			case 'privacy':
			case 'community': {
				Action.openUrl(J.Url[cmd]);
				break;
			};

			case 'contact': {
				this.onContactUrl();
				break;
			};

			case 'aiConnect': {
				Action.openAiApps(undefined, analytics.route.menuHelp);
				break;
			};

			case 'undo': {
				if (canUndo) {
					this.onUndo(rootId, route);
				} else {
					document.execCommand('undo');
				};
				break;
			};

			case 'redo': {
				if (canUndo) {
					this.onRedo(rootId, route);
				} else {
					document.execCommand('redo');
				};
				break;
			};

			case 'createObject': {
				this.pageCreate({}, route, [ I.ObjectFlag.SelectTemplate, I.ObjectFlag.DeleteEmpty ]);
				break;
			};

			case 'createSpace': {
				this.createSpace();
				break;
			};

			case 'saveAsHTML': {
				this.onSaveAsHTML();
				break;
			};

			case 'saveAsHTMLSuccess': {
				this.printRemove();
				S.Popup.close('export');
				break;
			};

			case 'save': {
				S.Popup.open('export', { data: { objectIds: [ rootId ], route: analytics.route.menuSystem, allowHtml: true } });
				break;
			};

			case 'exportTemplates': {
				Action.openDirectoryDialog({ buttonLabel: translate('commonExport') }, paths => {
					C.TemplateExportAll(paths[0], (message: any) => {
						if (message.error.code) {
							return;
						};

						Action.openPath(paths[0]);
					});
				});
				break;
			};

			case 'exportLocalstore': {
				Action.openDirectoryDialog({ buttonLabel: translate('commonExport') }, paths => {
					C.DebugExportLocalstore(paths[0], [], (message: any) => {
						if (!message.error.code) {
							Action.openPath(paths[0]);
						};
					});
				});
				break;
			};

			case 'debugSpace': {
				C.DebugSpaceSummary(S.Common.space, (message: any) => {
					if (!message.error.code) {
						U.Common.getElectron().fileWrite('debug-space-summary.json', JSON.stringify(message, null, 5), { encoding: 'utf8' });
						Action.openPath(tmpPath);
					};
				});
				break;
			};

			case 'debugStat': {
				C.DebugStat((message: any) => {
					if (!message.error.code) {
						U.Common.getElectron().fileWrite('debug-stat.json', JSON.stringify(message, null, 5), { encoding: 'utf8' });
						Action.openPath(tmpPath);
					};
				});
				break;
			};

			case 'debugTree': {
				const unanonymized = arg?.unanonymized || false;
				C.DebugTree(rootId, logPath, unanonymized, (message: any) => {
					if (!message.error.code) {
						Action.openPath(logPath);
					};
				});
				break;
			};

			case 'debugProcess': {
				C.DebugStackGoroutines(logPath, (message: any) => {
					if (!message.error.code) {
						Action.openPath(logPath);
					};
				});
				break;
			};

			case 'debugReconcile': {
				S.Popup.open('confirm', {
					data: {
						text: translate('popupConfirmActionReconcileText'),
						onConfirm: () => {
							C.FileReconcile(() => {
								Preview.toastShow({ text: translate('commonDone') });
							});
						},
					}
				});
				break;
			};

			case 'debugNetLog': {
				// The account start-up run: folded state, last snapshot and every update received.
				// An app-menu click is no page gesture, so the renderer's execCommand copy would be
				// a no-op here: the main process writes the clipboard instead
				Renderer.send('clipboardWrite', JSON.stringify(S.Recovery.getDebugInfo(), null, 2));
				Preview.toastShow({ text: U.String.sprintf(translate('toastCopy'), translate('recoveryStatusDebugLabel')) });
				break;
			};

			case 'debugNet': {
				const { networkConfig } = S.Auth;
				const { path } = networkConfig;

				C.DebugNetCheck(path, (message: any) => {
					const result = String(message.result || '').trim();

					if (!result) {
						return;
					};

					S.Popup.open('confirm', {
						className: 'isWide techInfo isLeft',
						data: {
							title: translate('menuHelpNet'),
							text: U.String.lbBr(result),
							textConfirm: translate('commonCopy'),
							colorConfirm: 'blank',
							canCancel: false,
							onConfirm: () => {
								U.Common.copyToast(translate('libKeyboardNetInformation'), result);
							},
						}
					});
				});
				break;
			};

			case 'debugLog': {
				C.DebugExportLog(tmpPath, (message: any) => {
					if (!message.error.code) {
						Action.openPath(tmpPath);
					};
				});
				break;
			};

			case 'debugProfiler': {
				C.DebugRunProfiler(30, I.ProfilerReason.UserRequest, '', (message: any) => {
					if (!message.error.code) {
						Action.openPath(message.path);
					};
				});
				break;
			};

			case 'debugReport': {
				const full = arg?.full || false;

				Action.openDirectoryDialog({ buttonLabel: translate('commonExport') }, paths => {
					C.DebugRunProfiler(0, I.ProfilerReason.UserRequest, '', () => {
						C.DebugExportReport(paths[0], full, (message: any) => {
							if (message.error.code) {
								return;
							};

							S.Popup.open('confirm', {
								data: {
									title: translate('popupConfirmDebugReportTitle'),
									text: translate('popupConfirmDebugReportText'),
									textConfirm: translate('commonShowInFolder'),
									canCancel: true,
									onConfirm: () => Action.openPath(U.Common.getElectron().dirName(message.path)),
								},
							});
						});
					});
				});
				break;
			};

			case 'submitReport': {
				S.Popup.open('submitReport', {
					data: {
						onSubmit: (description: string) => {
							C.DebugRunProfiler(0, I.ProfilerReason.UserRequest, '', () => {
								C.DebugExportReport(electron.commonPath(), false, (message: any) => {
									if (message.error.code) {
										return;
									};

									// Sentry envelope limit is ~20MB; keep attachments under ~10MB to be safe.
									const data = electron.logRead(message.path);

									Sentry.withScope(scope => {
										scope.setLevel('info');
										scope.setTag('report', 'user_submitted');
										scope.setFingerprint([ 'debug-report' ]);

										if (description) {
											scope.setContext('report', { description });
										};

										try {
											scope.setContext('summary', JSON.parse(message.summary));
										} catch (e) {
											scope.setExtra('summary', message.summary);
										};

										scope.addAttachment({
											filename: 'debug-report.zip',
											data,
											contentType: 'application/zip',
										});
										Sentry.captureMessage('Debug report');
									});

									C.DebugCleanupReport(message.lastModifiedTs);
									Preview.toastShow({ text: translate('commonDone') });
								});
							});
						},
					},
				});
				break;
			};

			case 'resetOnboarding': {
				Storage.delete('onboarding');
				Storage.delete('multichatsOnboarding');

				location.reload();
				break;
			};

			case 'interfaceLang': {
				Action.setInterfaceLang(arg);
				break;
			};

			case 'releaseChannel': {
				const cb = () => Renderer.send('setChannel', arg);

				if (arg == 'latest') {
					cb();
				} else {
					S.Popup.open('confirm', {
						className: 'isLeft',
						data: {
							iconParam: { name: 'popup/header/warning', color: 'orange' },
							title: translate('commonWarning'),
							text: translate('popupConfirmReleaseChannelText'),
							onConfirm: () => cb(),
							onCancel: () => Renderer.send('initMenu')
						},
					});
				};
				break;
			};

			case 'readAllMessages': {
				C.ChatReadAll();
				break;
			};

			case 'mouseNavigation': {
				if (!arg || this.isNavigationDisabled) {
					break;
				};

				switch (arg) {
					case 'left': {
						this.onBack(isPopup);
						break;
					};

					case 'right': {
						this.onForward(isPopup);
						break;
					};
				};
				break;
			};
		};
	};

	/**
	 * Handles contact URL action.
	 */
	onContactUrl () {
		const { account } = S.Auth;
		if (!account) {
			return;
		};

		C.AppGetVersion((message: any) => {
			let url = J.Url.contact;

			url = url.replace(/\%25os\%25/g, U.Common.getElectron().version.os);
			url = url.replace(/\%25version\%25/g, U.Common.getElectron().version.app);
			url = url.replace(/\%25build\%25/g, message.details);
			url = url.replace(/\%25middleware\%25/g, message.version);
			url = url.replace(/\%25accountId\%25/g, account.id);
			url = url.replace(/\%25analyticsId\%25/g, account.info.analyticsId);
			url = url.replace(/\%25deviceId\%25/g, account.info.deviceId);

			Action.openUrl(url);
		});
	};

	/**
	 * Handles membership upgrade action.
	 */
	onMembershipUpgradeViaEmail () {
		const participant = U.Space.getMyParticipant();

		Action.openUrl(J.Url.membershipUpgrade.replace(/\%25name\%25/g, participant?.resolvedName));
	};

	/**
	 * Handles tech info action.
	 */
	onTechInfo () {
		const { account } = S.Auth;

		C.AppGetVersion((message: any) => {
			let data = [
				[ translate('libKeyboardOSVersion'), U.Common.getElectron().version.os ],
				[ translate('libKeyboardAppVersion'), U.Common.getElectron().version.app ],
				[ translate('libKeyboardBuildNumber'), message.details ],
				[ translate('libKeyboardLibraryVersion'), message.version ],
			];

			if (account) {
				data = data.concat([
					[ translate('libKeyboardAccountId'), account.id ],
					[ translate('libKeyboardAnalyticsId'), account.info.analyticsId ],
					[ translate('libKeyboardDeviceId'), account.info.deviceId ],
					[ translate('popupSettingsEthereumIdentityTitle'), account.info.ethereumAddress ],
				]);
			};

			S.Popup.open('confirm', {
				className: 'isWide techInfo',
				data: {
					title: translate('menuHelpTech'),
					text: data.map(it => `<dl><dt>${it[0]}:</dt><dd>${it[1]}</dd></dl>`).join(''),
					textConfirm: translate('commonCopy'),
					colorConfirm: 'blank',
					canCancel: false,
					onConfirm: () => {
						U.Common.copyToast(translate('libKeyboardTechInformation'), data.map(it => `${it[0]}: ${it[1]}`).join('\n'));
					},
				}
			});
		});
	};

	/**
	 * Handles undo action.
	 * @param {string} rootId - The root object ID.
	 * @param {string} [route] - The route context.
	 * @param {function} [callBack] - Optional callback after undo.
	 */
	onUndo (rootId: string, route?: string, callBack?: (message: any) => void) {
		const { account } = S.Auth;
		if (!account) {
			return;
		};

		C.ObjectUndo(rootId, (message: any) => {
			if (message.blockId && message.range) {
				focus.set(message.blockId, message.range);
				focus.apply();
				focus.scroll(this.isPopup(), message.blockId);
			};

			callBack?.(message);
		});

		analytics.event('Undo', { route });
	};

	/**
	 * Handles redo action.
	 * @param {string} rootId - The root object ID.
	 * @param {string} [route] - The route context.
	 * @param {function} [callBack] - Optional callback after redo.
	 */
	onRedo (rootId: string, route?: string, callBack?: (message: any) => void) {
		const { account } = S.Auth;
		if (!account) {
			return;
		};

		C.ObjectRedo(rootId, (message: any) => {
			if (message.blockId && message.range) {
				focus.set(message.blockId, message.range);
				focus.apply();
				focus.scroll(this.isPopup(), message.blockId);
			};

			callBack?.(message);
		});

		analytics.event('Redo', { route });
	};

	/**
	 * Applies print styles to the document.
	 * @param {string} className - The class name to apply.
	 * @param {boolean} clearTheme - Whether to clear the theme.
	 */
	printApply (className: string, clearTheme: boolean) {
		const isPopup = this.isPopup();
		const html = document.documentElement;
		const body = document.body;
		U.Dom.addClass(html, 'printMedia');

		if (isPopup) {
			U.Dom.addClass(html, 'withPopup');
		};

		if (className) {
			U.Dom.addClass(html, className);
		};

		if (clearTheme) {
			U.Dom.addBodyClass('theme', '');
		};

		// Set background color for dark mode to ensure it's captured in PDF
		if (U.Dom.hasClass(html, 'themeDark') && !clearTheme) {
			const bgColor = getComputedStyle(body).getPropertyValue('--color-bg-primary').trim();
			if (bgColor) {
				U.Dom.css(html, { backgroundColor: bgColor });
				U.Dom.css(body, { backgroundColor: bgColor });
			};
		};

		// Convert table column widths from pixels to percentages to preserve proportions
		U.Dom.selectAll('.block.blockTable .row').forEach((row) => {
			const style = row.style.gridTemplateColumns;
			if (!style) {
				return;
			};

			const widths = style.split(' ').map(w => parseFloat(w) || 0);
			const total = widths.reduce((sum, w) => sum + w, 0);

			if (total > 0) {
				const percentages = widths.map(w => `${(w / total) * 100}%`).join(' ');
				row.style.setProperty('--print-columns', percentages);
				row.setAttribute('data-print-columns', 'true');
			};
		});

		focus.clearRange(true);
	};

	/**
	 * Removes print styles from the document.
	 */
	printRemove () {
		const html = document.documentElement;
		const body = document.body;

		U.Dom.removeClass(html, 'withPopup printMedia print save');
		U.Dom.css(html, { backgroundColor: '' });
		U.Dom.css(body, { backgroundColor: '' });

		S.Common.setThemeClass();

		// Clean up table print columns
		U.Dom.selectAll('.block.blockTable .row[data-print-columns]').forEach((row: HTMLElement) => {
			row.style.removeProperty('--print-columns');
			row.removeAttribute('data-print-columns');
		});

		U.Dom.eventDispatch(window, 'resize');
	};

	/**
	 * Handles print action for the current route.
	 * @param {string} [route] - The route context.
	 */
	onPrint (route?: string) {
		this.printApply('print', true);

		window.print();

		this.printRemove();
		analytics.event('Print', { route });
	};

	/**
	 * Saves the current page as HTML.
	 */
	onSaveAsHTML () {
		const rootId = this.getRootId();
		const object = S.Detail.get(rootId, rootId);

		this.printApply('save', false);

		// Wait for styles to be applied before capturing HTML
		requestAnimationFrame(() => {
			Renderer.send('winCommand', 'printHtml', { name: object.name });
		});
	};

	/**
	 * Prints the current page to PDF.
	 * @param {any} options - Print options.
	 */
	onPrintToPDF (options: any) {
		const rootId = this.getRootId();
		const object = S.Detail.get(rootId, rootId);
		const isDark = options.background === 'dark';

		if (isDark) {
			options.printBackground = true;
			options.margins = { top: 0, bottom: 0, left: 0, right: 0 };

			// Temporarily apply dark theme so CSS variables are active for PDF capture
			U.Dom.addBodyClass('theme', 'dark');
		};

		this.printApply('print', !isDark);

		// Wait for styles to be applied before capturing PDF
		requestAnimationFrame(() => {
			Renderer.send('winCommand', 'printPdf', { name: object.name, options });
		});
	};

	/**
	 * Handles search menu action.
	 * @param {string} value - The search value.
	 * @param {string} [route] - The route context.
	 * @param {boolean} [replaceMode] - Whether to open in replace mode.
	 */
	onSearchText (value: string, route?: string, replaceMode?: boolean) {
		const isPopup = this.isPopup();
		const popupMatch = this.getPopupMatch();
		const match = this.getMatch();
		const isChat = match.params.action == 'chat';

		let isDisabled = false;
		if (!isPopup) {
			isDisabled = this.isMainSet() || this.isMainGraph() || this.isMainVoid() || this.isMainArchive();
		} else {
			isDisabled = [ 'set', 'store', 'graph', 'archive' ].includes(popupMatch.params.action);
		};

		if (isDisabled) {
			return;
		};

		const menuId = isChat ? 'searchChat' : 'searchText';
		const element = U.Dom.getScrollContainer(isPopup) ? U.Dom.select('#header .side.center', U.Dom.getScrollContainer(isPopup)) : null;
		const menuParam: Partial<I.MenuParam> = {
			element,
			horizontal: I.MenuDirection.Center,
			vertical: I.MenuDirection.Bottom,
			classNameWrap: 'fromHeader',
			noBorderY: true,
			noFlipY: true,
			offsetY: -52,
			data: {},
		};

		if (isChat) {
			const rootId = this.getRootId();
			const object = S.Detail.get(rootId, rootId, [ 'chatId' ]);
			const chatId = object.chatId || rootId;

			menuParam.data = Object.assign(menuParam.data, {
				isPopup,
				rootId,
				chatId,
				route,
				scrollToMessage: (id: string) => {
					U.Dom.eventDispatch(window, 'scrollToMessage', { id });
				},
			});
		} else {
			const rootId = this.getRootId();
			const canWrite = U.Space.canMyParticipantWrite();
			const allowed = S.Block.checkFlags(rootId, rootId, [ I.RestrictionObject.Block ]);
			const object = S.Detail.get(rootId, rootId, [ 'isArchived', 'isDeleted' ], true);
			const root = S.Block.getLeaf(rootId, rootId);
			const isReadonly = !canWrite || !allowed || object.isArchived || object.isDeleted || (root ? root.isLocked() : false);

			menuParam.passThrough = true;
			menuParam.data = Object.assign(menuParam.data, {
				isPopup,
				value,
				route,
				replaceMode: !!replaceMode,
				isReadonly,
			});
		};

		analytics.event('ScreenSearchObject');

		S.Menu.closeAll(null, () => {
			S.Menu.open(menuId, menuParam);
		});
	};

	/**
	 * Handles search popup action.
	 * @param {string} route - The route context.
	 */
	onSearchPopup (route: string, param?: Partial<I.PopupParam>) {
		param = param || {};
		param.data = param.data || {};

		if (S.Popup.isOpen('search')) {
			S.Popup.close('search');
		} else {
			S.Popup.open('search', {
				...param,
				preventCloseByEscape: true,
				data: { ...param.data, isPopup: this.isPopup(), route },
			});
		};
	};

	/**
	 * Opens the search popup inside the quick search window. The popup fills the
	 * whole panel; closing it (Esc) dismisses the panel itself.
	 */
	onQuickSearchPopup () {
		if (S.Popup.isOpen('search')) {
			// Still up and settled - the panel was re-shown over its own popup, nothing to do
			if (!S.Popup.isAnimating('search')) {
				return;
			};

			// A fast panel close -> reopen lands inside the popup's close animation: onClose
			// (which hides the panel) fired on the spot, but the popup only leaves the list
			// J.Constant.delay.popup later, against the list as it looked when the close
			// began. Opening now would be worse than not opening - that pending write would
			// take the new popup with it and leave the panel an empty window. Let the close
			// land and open behind it; a reopen has to remount anyway to replay its animation
			window.clearTimeout(this.timeoutQuickSearchPopup);
			this.timeoutQuickSearchPopup = window.setTimeout(() => this.onQuickSearchPopup(), J.Constant.delay.popup);
			return;
		};

		window.clearTimeout(this.timeoutQuickSearchPopup);

		S.Popup.open('search', {
			className: 'isQuickSearch',
			preventCloseByEscape: true,
			onClose: () => Renderer.send('quickSearchClose'),
			data: {
				isPopup: false,
				isGlobal: true,
				route: analytics.route.globalShortcut,
			},
		});
	};

	/**
	 * Handles shortcut action.
	 */
	onShortcut () {
		if (!S.Popup.isOpen('shortcut')) {
			S.Popup.open('shortcut', { preventResize: true });
		} else {
			S.Popup.close('shortcut');
		};
	};

	/**
	 * Handles lock action for a root object.
	 * @param {string} rootId - The root object ID.
	 * @param {boolean} v - Lock state.
	 * @param {string} [route] - The route context.
	 */
	onLock (rootId: string, v: boolean, route?: string) {
		const block = S.Block.getLeaf(rootId, rootId);
		if (!block) {
			return;
		};

		S.Menu.closeAll([ 'blockContext' ]);

		C.BlockListSetFields(rootId, [
			{ blockId: rootId, fields: { ...block.fields, isLocked: v } },
		]);

		Preview.toastShow({ objectId: rootId, action: I.ToastAction.Lock, value: v });
		analytics.event((v ? 'LockPage' : 'UnlockPage'), { route });
	};

	/**
	 * Toggles lock state for the current object.
	 */
	onToggleLock () {
		const rootId = this.getRootId();
		const root = S.Block.getLeaf(rootId, rootId);
		
		if (root) {
			this.onLock(rootId, !root.isLocked(), analytics.route.shortcut);
		};
	};

	/**
	 * Sets the window title based on the current context.
	 */
	setWindowTitle () {
		const { pin } = S.Common;
		if (pin && !this.isPinChecked) {
			document.title = J.Constant.appName;
			return;
		};

		const match = this.getMatch();
		const rootId = this.getRootId();
		const { action, id } = match.params;
		const titles = {
			auth: translate('commonAuthentication'),
			void: translate('electronMenuNewTab'),
			graph: translate('commonGraph'),
			navigation: translate('commonFlow'),
			archive: translate('commonBin'),
		};

		let title = titles[action];

		if (action == 'settings') {
			if (id == 'spaceIndex') {
				title = translate('pageSettingsSpaceGeneralTab');
			} else
			if (id == 'account') {
				title = translate('popupSettingsProfileTitleTab');
			} else {
				const map = U.Menu.settingsSectionsMap();
				const mapped = map[id];

				title = mapped || translate('commonSettings');
			};
		};

		if (title) {
			U.Data.setWindowTitleText(title);
			U.Data.setTabTitleText(title, { action, id });
		} else {
			U.Data.setWindowTitle(rootId, rootId);
			U.Data.setTabTitle(rootId, rootId);
		};
	};

	/**
	 * Returns true if the current context is a popup.
	 * @returns {boolean}
	 */
	isPopup () {
		return S.Popup.isOpen('page');
	};

	/**
	 * Gets the root object ID for the current context.
	 * @param {boolean} [isPopup] - Whether to get for popup context.
	 * @returns {string} The root object ID.
	 */
	getRootId (isPopup?: boolean): string {
		const match = this.getMatch(isPopup);
		return match.params.objectId || match.params.id;
	};

	/**
	 * Gets the match object for the popup context.
	 * @returns {any} The match object.
	 */
	getPopupMatch () {
		const popup = U.Common.objectCopy(S.Popup.get('page'));
		const match: any = popup ? { ...popup?.param?.data?.matchPopup } : {};

		match.params = match.params || {};

		return match;
	};

	/**
	 * Gets the route match object from the router history.
	 * @returns {any} The route match object.
	 */
	getRouteMatch () {
		const route = U.Router.getRoute();
		const params = U.Router.getParam(route);

		return { route, params };
	};

	/**
	 * Gets the match object for the current context.
	 * @param {boolean} [isPopup] - Whether to get for popup context.
	 * @returns {any} The match object.
	 */
	getMatch (isPopup?: boolean) {
		const popup = undefined === isPopup ? this.isPopup() : isPopup;
		
		let ret: any = { params: {} };

		if (popup) {
			ret = Object.assign(ret, this.getPopupMatch());
		} else {
			ret = this.getRouteMatch();
		};

		ret.route = String(ret.route || '');
		return ret;
	};

	/**
	 * Returns true if the current context is the main view.
	 * @returns {boolean}
	 */
	isMain () {
		return this.getRouteMatch().params.page == 'main';
	};
	
	/**
	 * Returns true if the current context is the main editor.
	 * @returns {boolean}
	 */
	isMainEditor () {
		return this.isMain() && (this.getRouteMatch().params.action == 'edit');
	};

	/**
	 * Returns true if the current context is the main set view.
	 * @returns {boolean}
	 */
	isMainSet () {
		return this.isMain() && (this.getRouteMatch().params.action == 'set');
	};

	/**
	 * Returns true if the current context is the main graph view.
	 * @returns {boolean}
	 */
	isMainGraph () {
		return this.isMain() && (this.getRouteMatch().params.action == 'graph');
	};

	/**
	 * Returns true if the current context is the main chat view.
	 * @returns {boolean}
	 */
	isMainChat () {
		return this.isMain() && (this.getRouteMatch().params.action == 'chat');
	};

	/**
	 * Returns true if the current context is the main void view.
	 * @returns {boolean}
	 */
	isMainVoid () {
		return this.isMain() && (this.getRouteMatch().params.action == 'void');
	};

	/**
	 * Returns true if the current context is the main archive view.
	 * @returns {boolean}
	 */
	isMainArchive () {
		return this.isMain() && (this.getRouteMatch().params.action == 'archive');
	};

	/**
	 * Returns true if the current context is the main index view.
	 * @returns {boolean}
	 */
	isMainIndex () {
		return this.isMain() && (this.getRouteMatch().params.action == 'index');
	};

	/**
	 * Returns true if the current context is the main history view.
	 * @returns {boolean}
	 */
	isMainHistory () {
		return this.isMain() && (this.getRouteMatch().params.action == 'history');
	};

	/**
	 * Returns true if the current context is the main void view.
	 * @returns {boolean}
	 */
	isMainVoidError () {
		const match = this.getRouteMatch();
		return this.isMain() && (match.params.action == 'void') && (match.params.id == 'error');
	};

	/**
	 * Returns true if the current context is the main type view.
	 * @returns {boolean}
	 */
	isMainType () {
		return this.isMain() && (this.getRouteMatch().params.action == 'type');
	};

	/**
	 * Returns true if the current context is the main settings view.
	 * @returns {boolean}
	 */
	isMainSettings () {
		return this.isMain() && (this.getRouteMatch().params.action == 'settings');
	};

	/**
	 * Returns true if the current context is the auth view.
	 * @returns {boolean}
	 */
	isAuth () {
		return this.getRouteMatch().params.page == 'auth';
	};

	/**
	 * Returns true if the current context is the auth pin check view.
	 * @returns {boolean}
	 */
	isAuthPinCheck () {
		return this.isAuth() && (this.getRouteMatch().params.action == 'pin-check');
	};

	/**
	 * Returns true if the current popup context is the main view.
	 * @returns {boolean}
	 */
	isPopupMain () {
		return (this.getPopupMatch().params.page == 'main');
	};

	/**
	 * Returns true if the current popup context is the main history view.
	 * @returns {boolean}
	 */
	isPopupMainHistory () {
		return this.isPopupMain() && (this.getPopupMatch().params.action == 'history');
	};
	
	/**
	 * Sets the focus state.
	 * @param {boolean} v - The focus state.
	 */
	setFocus (v: boolean) {
		this.isFocused = v;
	};
	
	/**
	 * Sets the resize state.
	 * @param {boolean} v - The resize state.
	 */
	setResize (v: boolean) {
		this.isResizing = v;
	};
	
	/**
	 * Sets the dragging state.
	 * @param {boolean} v - The dragging state.
	 */
	setDragging (v: boolean) {
		this.isDragging = v;
	};

	/**
	 * Sets the pin checked state.
	 * @param {boolean} v - The pin checked state.
	 */
	setPinChecked (v: boolean) {
		v = Boolean(v);

		if (this.isPinChecked === v) {
			return;
		};

		this.isPinChecked = v;
		// Pass pin timeout and whether a PIN is set to main process
		Renderer.send('setPinChecked', v, v ? S.Common.pinTime : 0, Boolean(S.Common.pin));
	};

	/**
	 * The PIN was entered: on to where the app was going in this tab (the restored route U.Data.onSpaceSwitch kept
	 * through the PIN, so a pinned tab gets its page back and a waiting AI link opens, B3), else the dashboard.
	 */
	onPinChecked () {
		const { account } = S.Auth;
		const { redirect } = S.Common;

		this.setPinChecked(true);

		if (account) {
			redirect ? U.Router.go(redirect, {}) : U.Space.openDashboard();
		} else {
			U.Router.go('/auth/select', { replace: true });
		};

		S.Common.redirectSet('');
	};

	/**
	 * Sets the source object.
	 * @param {any} source - The source object.
	 */
	setSource (source: any) {
		this.source = U.Common.objectCopy(source);
	};

	/**
	 * Sets the selection clear disabled state.
	 * @param {boolean} v - The state value.
	 */
	setSelectionClearDisabled (v: boolean) {
		this.isSelectionClearDisabled = v;
	};

	/**
	 * Sets the composition state.
	 * @param {boolean} v - The composition state.
	 */
	setComposition (v: boolean) {
		this.isComposition = v;
	};

	/**
	 * Sets the shortcut editing state.
	 * @param {boolean} v - The shortcut editing state.
	 */
	setShortcutEditing (v: boolean) {
		this.isShortcutEditing = v;
	};

	/**
	 * Reports user activity to the main process for centralized pin timeout tracking.
	 * The main process manages a single timer for all tabs/windows.
	 */
	initPinCheck () {
		const { account } = S.Auth;
		const { pin, windowIsFocused } = S.Common;

		if (!account || !pin || !windowIsFocused) {
			return;
		};

		// Report activity to main process to reset the centralized timer
		Renderer.send('resetPinTimer');
	};

	/**
	 * Restores the source object from backup.
	 */
	closeTocSidebar (isPopup: boolean) {
		if (S.Common.getRightSidebarState(isPopup).page == 'object/tableOfContents') {
			sidebar.rightPanelClose(isPopup, false);
		};
	};

	restoreSource () {
		if (!this.source) {
			return;
		};

		const { type, data } = this.source;

		switch (type) {
			case I.Source.Popup:
				window.setTimeout(() => S.Popup.open(data.id, data.param), S.Popup.getTimeout());
				break;
		};

		this.setSource(null);
	};
	
	/**
	 * Disables or enables mouse interactions.
	 * @param {boolean} v - The state value.
	 */
	disableMouse (v: boolean) {
		this.isMouseDisabled = v;
	};

	/**
	 * Disables or enables navigation.
	 * @param {boolean} v - The state value.
	 */
	disableNavigation (v: boolean) {
		this.isNavigationDisabled = v;
	};

	/**
	 * Disables or enables blur events.
	 * @param {boolean} v - The state value.
	 */
	disableBlur (v: boolean) {
		this.isBlurDisabled = v;
	};

	/**
	 * Disables or enables context menu.
	 * @param {boolean} v - The state value.
	 */
	disableContext (v: boolean) {
		this.isContextDisabled = v;
	};

	/**
	 * Disables or enables context close events.
	 * @param {boolean} v - The state value.
	 */
	disableContextClose (v: boolean) {
		this.isContextCloseDisabled = v;
	};

	/**
	 * Disables or enables context open events.
	 * @param {boolean} v - The state value.
	 */
	disableContextOpen (v: boolean) {
		this.isContextOpenDisabled = v;
	};
	
	/**
	 * Disables or enables preview events.
	 * @param {boolean} v - The state value.
	 */
	disablePreview (v: boolean) {
		this.isPreviewDisabled = v;
	};

	/**
	 * Disables or enables close events.
	 * @param {boolean} v - The state value.
	 */
	disableClose (v: boolean) {
		this.isCloseDisabled = v;
	};

	/**
	 * Disables or enables paste events.
	 * @param {boolean} v - The state value.
	 */
	disablePaste (v: boolean) {
		this.isPasteDisabled = v;
	};

	/**
	 * Disables or enables selection events.
	 * @param {boolean} v - The state value.
	 */
	disableSelection (v: boolean) {
		this.isSelectionDisabled = v;
	};

	/**
	 * Disables or enables common drop events.
	 * @param {boolean} v - The state value.
	 */
	disableCommonDrop (v: boolean) {
		this.isCommonDropDisabled = v;
	};

	/**
	 * Gets the mark parameter for the current selection.
	 * @returns {{ key: string; type: I.MarkType; param: string; }[]} The mark parameter.
	 */
	getMarkParam () {
		return [
			{ key: 'textBold',		 type: I.MarkType.Bold,		 param: '' },
			{ key: 'textItalic',	 type: I.MarkType.Italic,	 param: '' },
			{ key: 'textUnderlined', type: I.MarkType.Underline, param: '' },
			{ key: 'textStrike',	 type: I.MarkType.Strike,	 param: '' },
			{ key: 'textLink',		 type: I.MarkType.Link,		 param: '' },
			{ key: 'textCode',		 type: I.MarkType.Code,		 param: '' },
			{ key: 'textColor',		 type: I.MarkType.Color,	 param: '' },
			{ key: 'textBackground', type: I.MarkType.BgColor,	 param: '' },
		];
	};
	
	/**
	 * Returns true if the event is a special key event.
	 * @param {any} e - The event object.
	 * @returns {boolean}
	 */
	isSpecial(e: any): boolean {
		const fk = Array.from({ length: 24 }, (_, i) => `F${i + 1}`);
		const sk = new Set([
			Key.escape, Key.backspace, Key.delete, Key.tab, Key.enter, Key.shift, Key.ctrl, Key.alt, Key.meta,
			Key.left, Key.up, Key.right, Key.down,
			'PageUp', 'PageDown', 'Home', 'End', 'Insert', 'CapsLock', 
			'NumLock', 'ScrollLock', 'Pause', 'PrintScreen', 'ContextMenu', 'Dead',
			...fk,
		].map(it => it.toLowerCase()));
		
		return sk.has(this.eventKey(e));
	};

	/**
	 * Returns true if the event is an arrow key event.
	 * @param {any} e - The event object.
	 * @returns {boolean}
	 */
	isArrow (e: any): boolean {
		return [ Key.up, Key.down, Key.left, Key.right ].includes(this.eventKey(e));
	};

	/**
	 * Returns true if the event includes a command key.
	 * @param {any} e - The event object.
	 * @returns {boolean}
	 */
	withCommand (e: any): boolean {
		return e.shiftKey || e.ctrlKey || e.metaKey || e.altKey;
	};

	/**
	 * Gets the event key from the event object.
	 * @param {any} e - The event object.
	 * @returns {string} The event key.
	 */
	eventKey (e: any) {
		return e && e.key ? e.key.toLowerCase() : '';
	};

	/**
	 * Tracks the physical Shift key state from capture-phase key events. The browser keeps
	 * reporting a stale e.shiftKey when the Shift keyup is lost (Alt+Tab, window switch),
	 * which makes plain Enter behave as Shift+Enter until Shift is pressed again.
	 *
	 * Known tradeoff: the state resets on window blur, and re-focusing while physically
	 * holding Shift fires no Shift keydown to re-arm it, so the first shifted shortcut
	 * after re-focus can be treated as unshifted. Partially self-heals below: a shifted
	 * printable character (uppercase with e.shiftKey, CapsLock off) proves a physical Shift.
	 * @param {any} e - The keyboard event.
	 */
	trackShift (e: any) {
		const key = String(e.key || '');

		if (this.eventKey(e) == Key.shift) {
			this.isShiftPressed = (e.type == 'keydown');
		} else
		if (!e.shiftKey) {
			this.isShiftPressed = false;
		} else
		if (
			(e.type == 'keydown') &&
			(key.length == 1) &&
			(key != key.toLowerCase()) &&
			!e.getModifierState?.('CapsLock')
		) {
			// An uppercase printable character cannot come from a phantom modifier alone —
			// the OS shifted it, so a physical Shift is being held: re-arm the tracker
			this.isShiftPressed = true;
		};
	};

	/**
	 * Cross-checks e.shiftKey against the tracked physical Shift state, to ignore a
	 * phantom modifier left behind by a lost Shift keyup (e.g. after Alt+Tab).
	 * @param {any} e - The keyboard event.
	 * @returns {boolean} Whether Shift is genuinely held.
	 */
	isRealShift (e: any): boolean {
		return e.shiftKey && (this.isShiftPressed || (this.eventKey(e) == Key.shift));
	};

	/**
	 * Gets the meta keys from the event object.
	 * @param {any} e - The event object.
	 * @returns {string[]} The meta keys.
	 */
	metaKeys (e: any): string[] {
		const ret = [];

		if (this.isRealShift(e)) {
			ret.push(Key.shift);
		};
		if (e.altKey) {
			ret.push(Key.alt);
		};
		if (e.ctrlKey) {
			ret.push('ctrl');
		};
		if (e.metaKey) {
			ret.push('cmd');
		};
		return ret;
	};

	isCmd (e: any): boolean {
		return U.Common.isPlatformMac() ? e.metaKey : e.ctrlKey;
	};

	/**
	 * Returns true when a key event belongs to an IME composition, such as the Enter that confirms it.
	 * Reads only the event itself: the shared isComposition flag can stay stuck when compositionend is lost.
	 * keyCode 229 also covers browsers that fire compositionend before the confirming keydown (Safari).
	 * @param {any} e - The keyboard event, native or React synthetic.
	 */
	isComposingEvent (e: any): boolean {
		return Boolean(e.isComposing || e.nativeEvent?.isComposing || (e.keyCode == 229));
	};

	/**
	 * Handles a keyboard shortcut.
	 * @param {string} s - The shortcut name.
	 * @param {any} e - The event object.
	 * @param {function} callBack - The callback to execute if shortcut matches.
	 */
	shortcut (s: string, e: any, callBack: (pressed: string) => void) {
		if (!e || !e.key || this.isShortcutEditing || this.isComposingEvent(e)) {
			return;
		};

		const a = s.split(',').map(it => it.trim());
		const key = this.eventKey(e);
		const which = e.which;
		const metaKeys = this.metaKeys(e);

		let pressed = [];
		let res = '';

		if (metaKeys.length) {
			pressed = pressed.concat(metaKeys);
		};

		// Cmd + Alt + N hack (only apply when both cmd and alt are pressed)
		if ((which == J.Key.dead) && metaKeys.includes('cmd') && metaKeys.includes('alt')) {
			pressed.push('n');
		};

		for (const item of a) {
			let keys = [];

			if (this.shortcuts[item]) {
				keys = this.shortcuts[item].keys || [];
			} else {
				keys = item.split('+');
			};

			if (!keys.length) {
				continue;
			};

			keys.sort();

			for (const k of keys) {
				if (which == J.Key[k]) {
					pressed.push(k);
				} else
				if (k == key) {
					pressed.push(key);
				};
			};

			const check = U.Common.arrayUnique(pressed).sort().join('+');

			if (check == keys.join('+')) {
				res = item;
			};
		};

		if (res) {
			if (this.shortcuts[res]) {
				analytics.event('UseShortcut', { name: res });
			};

			callBack(res);
		};
	};

	/**
	 * Gets the caption for a shortcut by ID.
	 * @param {string} id - The shortcut ID.
	 * @returns {string} The caption.
	 */
	getCaption (id: string) {
		let ret = '';
		if (this.shortcuts[id]) {
			ret = (this.shortcuts[id].symbols || []).join(' + ');
		};
		return ret;
	};

	/**
	 * Gets the keys for a shortcut by ID.
	 * @param {string} id - The shortcut ID.
	 * @returns {string[]} The keys.
	 */
	getKeys (id: string) {
		return this.shortcuts[id]?.keys || [];
	};

	/**
	 * Gets the symbols for a list of keys.
	 * @param {string[]} keys - The list of keys.
	 * @returns {string[]} The symbols.
	 */
	getSymbolsFromKeys (keys: string[]) {
		const isMac = U.Common.isPlatformMac();

		return keys.map((key: string) => {
			if (key === this.cmdKey()) {
				return this.cmdSymbol();
			};
			if (key == Key.shift) {
				return this.shiftSymbol();
			};
			if (key == Key.alt) {
				return this.altSymbol();
			};
			if ((key == 'ctrl') && isMac) {
				return '&#8963;';
			};
			if (key == Key.enter) {
				return '&#8629;';
			};
			if (key == Key.delete) {
				return 'Del';
			};
			if (key == Key.left) {
				return '←';
			};
			if (key == Key.up) {
				return '↑';
			};
			if (key == Key.right) {
				return '→';
			};
			if (key == Key.down) {
				return '↓';
			};
			if (key == 'comma') {
				return ',';
			};
			if (key == Key.escape) {
				return 'Esc';
			};
			return U.String.ucFirst(key);
		});
	};

	/**
	 * Gets the command symbol for the current platform.
	 * @returns {string} The command symbol.
	 */
	cmdSymbol () {
		return U.Common.isPlatformMac() ? '&#8984;' : 'Ctrl';
	};

	/**
	 * Gets the alt symbol for the current platform.
	 * @returns {string} The alt symbol.
	 */
	altSymbol () {
		return U.Common.isPlatformMac() ? '&#8997;' : 'Alt';
	};

	/**
	 * Gets the shift symbol for the current platform.
	 * @returns {string} The shift symbol.
	 */
	shiftSymbol () {
		return '&#x21E7;';
	};

	/**
	 * Gets the command key for the current platform.
	 * @returns {string} The command key.
	 */
	cmdKey () {
		return U.Common.isPlatformMac() ? 'cmd' : 'ctrl';
	};

	getPageClass (prefix: string, isPopup: boolean) {
		const spaceview = U.Space.getSpaceview();
		const { page, action, id } = this.getMatch(isPopup).params;

		return [ 
			U.String.toCamelCase([ prefix, page ].join('-')),
			U.String.toCamelCase([ prefix, page, action, id ].join('-')),
			U.String.toCamelCase([ prefix, page, action ].join('-')),
			U.Dom.getContainerClassName(isPopup),
			U.Data.spaceClass(spaceview.spaceType),
		].join(' ');
	};

	setBodyClass () {
		// Extension manages its own html classes
		if (window.isExtension) {
			return;
		};

		const { config, singleTab, isFullScreen, vaultIsMinimal } = S.Common;
		const { alwaysShowTabs, debug } = config;
		const platform = U.Common.getPlatform();
		const electron = U.Common.getElectron();
		const theme = electron.getTheme();
		const cn = [
			this.getPageClass('body', false),
			U.String.toCamelCase([ 'platform', platform ].join('-')),
		];

		if (theme) {
			cn.push(U.String.toCamelCase([ 'theme', theme ].join('-')));
		};
		if (debug.ui) {
			cn.push('debug');
		};
		if (isFullScreen) {
			cn.push('isFullScreen');
		};
		if (singleTab && !alwaysShowTabs) {
			cn.push('isSingleTab');
		};
		if (vaultIsMinimal) {
			cn.push('vaultIsMinimal');
		};
		if (!config.showMenuBar) {
			cn.push('noMenuBar');
		};

		document.documentElement.className = cn.join(' ');
	};

};

export enum Key {
	backspace	 = 'backspace',
	delete		 = 'delete',
	tab			 = 'tab',
	enter		 = 'enter',
	shift		 = 'shift',
	alt			 = 'alt',
	ctrl		 = 'control',
	meta		 = 'meta',
	escape		 = 'escape',
	space		 = 'space',
	left		 = 'arrowleft',
	up			 = 'arrowup',
	right		 = 'arrowright',
	down		 = 'arrowdown',
	a			 = 'a',
	b			 = 'b',
	c			 = 'c',
	d			 = 'd',
	e			 = 'e',
	i			 = 'i',
	k			 = 'k',
	l			 = 'l',
	n			 = 'n',
	o			 = 'o',
	p			 = 'p',
	s			 = 's',
	v			 = 'v',
	x			 = 'x',
	y			 = 'y',
	z			 = 'z',
	slash		 = '/',
};

export const keyboard: Keyboard = new Keyboard();
