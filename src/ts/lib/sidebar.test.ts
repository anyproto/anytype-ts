import { describe, it, expect } from 'vitest';
import { getAutoHideDecision, getResizeDecision, type AutoHideInput, type ResizeInput } from './sidebar';

/**
 * Regression coverage for the auto-hide ("Automatically show and hide sidebars")
 * bug where opening the widget panel — via header icon or keyboard shortcut — while
 * the cursor sits in the content area (e.g. a chat) collapsed it again immediately.
 *
 * Root cause: the hide decision was purely the cursor's x vs. a fixed boundary, so an
 * explicit open with the pointer already past the boundary hid the panel on the very
 * next mouse move. The `armed` latch only allows auto-hide once the pointer has been
 * over a visible open panel.
 *
 * Geometry (J.Size.sidebar): left.min = 72, default left width = 284, sub-left width = 336.
 * - Hide boundary  = leftWidth + subLeftWidth + (leftClosed ? 0 : leftMin) + 30.
 * - Arm region     = (leftClosed ? 0 : leftWidth) + (subLeftClosed ? 0 : subLeftWidth)
 *                    i.e. the actually-visible panel width — narrower than the hide boundary.
 *
 * The stateful half of the fix — resetting the latch on every open so an explicit
 * open never inherits a stale `armed` from a previous show — lives in
 * leftPanelOpen / leftPanelSubPageOpen and is verified by inspection (those paths are
 * pure DOM/store side-effects). The pure function here owns the position logic.
 */
describe('getAutoHideDecision', () => {

	const LEFT_MIN = 72;

	// Vault closed, widget open → boundary = 284 + 336 + 0 + 30 = 650.
	const widgetOnly = (over: Partial<AutoHideInput>): AutoHideInput => ({
		x: 0,
		leftClosed: true,
		leftWidth: 284,
		subLeftClosed: false,
		subLeftWidth: 336,
		leftMinWidth: LEFT_MIN,
		armed: false,
		popupOpen: false,
		menuOpen: false,
		...over,
	});

	// Vault open + widget open → boundary = 284 + 336 + 72 + 30 = 722.
	const bothOpen = (over: Partial<AutoHideInput>): AutoHideInput => ({
		x: 0,
		leftClosed: false,
		leftWidth: 284,
		subLeftClosed: false,
		subLeftWidth: 336,
		leftMinWidth: LEFT_MIN,
		armed: false,
		popupOpen: false,
		menuOpen: false,
		...over,
	});

	it('does NOT hide a freshly opened widget when the cursor is in the content area (the bug)', () => {
		// Cursor parked in the chat (x past the boundary), latch not yet armed.
		const d = getAutoHideDecision(widgetOnly({ x: 900, armed: false }));

		expect(d.hide).toBe(false);
		expect(d.armed).toBe(false);
	});

	it('does NOT hide both freshly opened panels when the cursor is in the content area', () => {
		const d = getAutoHideDecision(bothOpen({ x: 900, armed: false }));

		expect(d.hide).toBe(false);
		expect(d.armed).toBe(false);
	});

	it('arms the latch once the pointer is over the visible panel', () => {
		// Visible widget spans [0, 336] when the vault is closed.
		const d = getAutoHideDecision(widgetOnly({ x: 200, armed: false }));

		expect(d.armed).toBe(true);
		expect(d.show).toBe(false);
		expect(d.hide).toBe(false);
	});

	it('does NOT arm in the dead zone between the visible panel and the hide boundary', () => {
		// x=400 is right of the visible widget (336) but left of the hide boundary (650):
		// over the content, not the panel — so it must not arm, and must not hide.
		const d = getAutoHideDecision(widgetOnly({ x: 400, armed: false }));

		expect(d.armed).toBe(false);
		expect(d.hide).toBe(false);
	});

	it('stays open across a content-only sweep that never touches the panel', () => {
		// Freshly opened (armed=false); pointer moves through the dead zone and out, never < 336.
		let armed = false;
		for (const x of [ 400, 500, 650, 900 ]) {
			const d = getAutoHideDecision(widgetOnly({ x, armed }));
			armed = d.armed;
			expect(d.hide).toBe(false);
		};
		expect(armed).toBe(false);
	});

	it('hides once armed and the pointer leaves past the boundary', () => {
		const d = getAutoHideDecision(widgetOnly({ x: 900, armed: true }));

		expect(d.hide).toBe(true);
		expect(d.armed).toBe(true);
	});

	it('supports the full hover lifecycle: enter arms, exit hides', () => {
		// Pointer enters the panel.
		const entered = getAutoHideDecision(bothOpen({ x: 150, armed: false }));
		expect(entered.armed).toBe(true);
		expect(entered.hide).toBe(false);

		// Pointer moves out past the boundary → now allowed to hide.
		const left = getAutoHideDecision(bothOpen({ x: 800, armed: entered.armed }));
		expect(left.hide).toBe(true);
	});

	it('shows when the pointer is at the left edge', () => {
		const d = getAutoHideDecision(widgetOnly({ x: 5, armed: false }));

		expect(d.show).toBe(true);
		// The edge is inside the region, so an open panel arms here too.
		expect(d.armed).toBe(true);
	});

	it('disarms when both panels are closed', () => {
		const d = getAutoHideDecision({
			x: 5,
			leftClosed: true,
			leftWidth: 284,
			subLeftClosed: true,
			subLeftWidth: 336,
			leftMinWidth: LEFT_MIN,
			armed: true,
			popupOpen: false,
			menuOpen: false,
		});

		expect(d.armed).toBe(false);
		// Both closed: hovering the edge should still offer to show.
		expect(d.show).toBe(true);
	});

	it('does not show while a popup is open', () => {
		const d = getAutoHideDecision(widgetOnly({ x: 5, popupOpen: true }));

		expect(d.show).toBe(false);
	});

	it('neither shows nor hides while a menu is open', () => {
		const show = getAutoHideDecision(widgetOnly({ x: 5, menuOpen: true }));
		expect(show.show).toBe(false);

		const hide = getAutoHideDecision(widgetOnly({ x: 900, armed: true, menuOpen: true }));
		expect(hide.hide).toBe(false);
	});

	// Guards the reason leftPanelOpen / leftPanelSubPageOpen reset the latch on open:
	// a leaked armed=true (e.g. from a prior show that was closed without a mouse move)
	// combined with a discontinuous first move into the content area would hide a panel
	// the instant it reopened. Resetting armed=false on open prevents exactly this.
	it('would hide on a discontinuous move if armed leaked true (hence the reset-on-open)', () => {
		const leaked = getAutoHideDecision(widgetOnly({ x: 900, armed: true }));
		expect(leaked.hide).toBe(true);

		const reset = getAutoHideDecision(widgetOnly({ x: 900, armed: false }));
		expect(reset.hide).toBe(false);
	});

});

/**
 * Regression coverage for the vault collapsing whenever a space or object was opened in a
 * narrow window (1024 px), right after the user had opened it explicitly.
 *
 * Root cause: keyboard.onResize collapsed the vault on every window resize event while the
 * page was narrower than the threshold, and menus, popups and page opens dispatch synthetic
 * resize events at an unchanged window width. Only a window that actually got narrower may
 * collapse it now.
 *
 * Geometry: window 1024, vault 284, widgets 336 → page 404, below the 480 close threshold.
 */
describe('getResizeDecision', () => {

	const input = (over: Partial<ResizeInput>): ResizeInput => ({
		windowWidth: 1024,
		prevWindowWidth: 1024,
		containerWidth: 404,
		leftClosed: false,
		leftSavedClosed: false,
		leftWidth: 284,
		threshold: 480,
		hideSidebar: false,
		...over,
	});

	it('keeps an open vault on a resize event at an unchanged window width', () => {
		expect(getResizeDecision(input({}))).toEqual({ close: false, open: false });
	});

	it('collapses the vault when the window gets narrower and the page is cramped', () => {
		expect(getResizeDecision(input({ prevWindowWidth: 1100 })).close).toBe(true);
	});

	it('collapses a cramped vault on the first measurement, so the page starts collapsed', () => {
		expect(getResizeDecision(input({ prevWindowWidth: 0 })).close).toBe(true);
	});

	it('keeps the vault when the window gets wider, even if the page is still cramped', () => {
		expect(getResizeDecision(input({ windowWidth: 1040, containerWidth: 420 })).close).toBe(false);
	});

	it('keeps the vault when the window gets narrower but the page still has room', () => {
		expect(getResizeDecision(input({ windowWidth: 1400, prevWindowWidth: 1500, containerWidth: 780 })).close).toBe(false);
	});

	it('restores a vault it collapsed once the page has room for it again', () => {
		const decision = getResizeDecision(input({ windowWidth: 1300, containerWidth: 964, leftClosed: true }));
		expect(decision).toEqual({ close: false, open: true });
	});

	it('does not restore a vault the user closed, nor one the auto-hide setting manages', () => {
		const roomy = { windowWidth: 1300, containerWidth: 964, leftClosed: true };

		expect(getResizeDecision(input({ ...roomy, leftSavedClosed: true })).open).toBe(false);
		expect(getResizeDecision(input({ ...roomy, hideSidebar: true })).open).toBe(false);
	});

});
