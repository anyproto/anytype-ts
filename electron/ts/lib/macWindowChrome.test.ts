import { describe, it, expect } from 'vitest';
import { getMacWindowButtonPosition } from './macWindowChrome';

describe('macOS window controls', () => {
	it('preserves the default native position at 100% zoom', () => {
		expect(getMacWindowButtonPosition(1)).toEqual({ x: 12, y: 19 });
	});

	it('aligns the native buttons when the editor is zoomed out or in', () => {
		expect(getMacWindowButtonPosition(1 / 1.2)).toEqual({ x: 12, y: 15 });
		expect(getMacWindowButtonPosition(1.2)).toEqual({ x: 12, y: 24 });
		for (let level = -5; level <= 5; level++) {
			const scale = 1.2 ** level;
			const position = getMacWindowButtonPosition(scale);
			expect(position.y).toBeGreaterThanOrEqual(0);
			expect(Math.abs(position.y + 7 - 26 * scale)).toBeLessThanOrEqual(0.5);
		};
	});

	it('keeps the native buttons within the fixed-height tab strip', () => {
		expect(getMacWindowButtonPosition(1, 52)).toEqual({ x: 12, y: 19 });
		expect(getMacWindowButtonPosition(1 / 1.2, 52)).toEqual({ x: 12, y: 15 });
		expect(getMacWindowButtonPosition(1.2 ** 5, 52)).toEqual({ x: 12, y: 38 });
	});

	it('falls back to the default position for an unavailable zoom factor', () => {
		for (const factor of [0, -1, NaN, Infinity]) {
			expect(getMacWindowButtonPosition(factor)).toEqual({ x: 12, y: 19 });
		};
	});
});
