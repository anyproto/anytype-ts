interface StickyToolbarGeometry {
	pageHeaderBottom: number;
	toolbarTop: number;
	toolbarBottom: number;
	gridBottom: number;
	rowHeight: number;
};

// Coordinates are viewport-relative because the cloned grid header is fixed.
// A toolbar that has not reached its sticky offset must not pin the row early.
export const getPinnedGridHeaderTop = (rowTop: number, defaultTop: number, toolbar?: StickyToolbarGeometry): number | null => {
	if (!toolbar) {
		return rowTop <= defaultTop ? defaultTop : null;
	};

	const { pageHeaderBottom, toolbarTop, toolbarBottom, gridBottom, rowHeight } = toolbar;
	const top = toolbarTop <= pageHeaderBottom + 1 ? Math.max(pageHeaderBottom, toolbarBottom) : pageHeaderBottom;

	return (rowTop <= top) && (gridBottom >= top + rowHeight) ? top : null;
};
