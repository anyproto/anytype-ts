import { describe, expect, it } from 'vitest';
import { getPinnedGridHeaderTop } from './gridHeaderPosition';

describe('getPinnedGridHeaderTop', () => {
	const toolbar = {
		pageHeaderBottom: 72,
		toolbarTop: 72,
		toolbarBottom: 130,
		gridBottom: 900,
		rowHeight: 36,
	};

	it('preserves the original offset for non-sticky pages (including short windows)', () => {
		expect(getPinnedGridHeaderTop(53, 52)).toBeNull();
		expect(getPinnedGridHeaderTop(52, 52)).toBe(52);
	});

	it('does not pin a row before the toolbar reaches the page header', () => {
		expect(getPinnedGridHeaderTop(260, 52, { ...toolbar, toolbarTop: 202, toolbarBottom: 260 })).toBeNull();
	});

	it('pins the grid below the toolbar, taking the page viewport offset into account', () => {
		expect(getPinnedGridHeaderTop(105, 52, toolbar)).toBe(130);
		expect(getPinnedGridHeaderTop(131, 52, toolbar)).toBeNull();
	});

	it('repositions under variable-height chips when the filters wrap or collapse', () => {
		expect(getPinnedGridHeaderTop(105, 52, { ...toolbar, toolbarBottom: 210 })).toBe(210);
		expect(getPinnedGridHeaderTop(105, 52, toolbar)).toBe(130);
	});

	it('tolerates fractional viewport positions without a one-pixel overlap', () => {
		expect(getPinnedGridHeaderTop(104, 52, { ...toolbar, toolbarTop: 72.5, toolbarBottom: 130.5 })).toBe(130.5);
	});

	it('releases the cloned row when the grid can no longer contain it', () => {
		expect(getPinnedGridHeaderTop(105, 52, { ...toolbar, gridBottom: 165 })).toBeNull();
		expect(getPinnedGridHeaderTop(105, 52, { ...toolbar, gridBottom: 166 })).toBe(130);
	});

	it('does not leave an orphaned cloned row when the toolbar and grid leave the viewport', () => {
		expect(getPinnedGridHeaderTop(-200, 52, { ...toolbar, toolbarTop: -100, toolbarBottom: -42, gridBottom: 60 })).toBeNull();
	});
});
