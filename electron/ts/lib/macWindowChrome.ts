// BrowserWindow traffic lights use native points, while the 52px web toolbar
// follows Chromium page zoom. Preserve the existing 12/19 position at 100%.
const TOOLBAR_CENTER = 26;
const WINDOW_BUTTON_RADIUS = 7;

export const getMacWindowButtonPosition = (zoomFactor: number, tabBarHeight?: number) => {
	const scale = Number.isFinite(zoomFactor) && (zoomFactor > 0) ? zoomFactor : 1;
	let y = Math.max(0, Math.round(TOOLBAR_CENTER * scale - WINDOW_BUTTON_RADIUS));

	// A separate tab strip has a fixed native height. Keep the buttons inside
	// it even if Chromium has propagated zoom to the strip itself.
	if (tabBarHeight !== undefined) {
		y = Math.min(y, Math.max(0, tabBarHeight - 2 * WINDOW_BUTTON_RADIUS));
	};

	return { x: 12, y };
};
