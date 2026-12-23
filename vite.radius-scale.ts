import type { Plugin } from 'postcss';

/** Corners from this size up are pills, which stay round whatever the scale */
const PILL = 100;

/**
 * `8px 0px` → `calc(8px * var(--radius-scale, 1)) 0px`. Percentages (circles), pills and keywords stay as they are.
 */
export const scaleRadius = (value: string): string => {
	if (/calc|var|\//.test(value)) {
		return value;
	};

	return value.replace(/(\d*\.?\d+)px/g, (s, n) => {
		const size = Number(n);
		return (size && (size < PILL)) ? `calc(${s} * var(--radius-scale, 1))` : s;
	});
};

/**
 * Lets one CSS variable square the corners of the whole app: "Use Omarchy style" sets --radius-scale to 0
 * (src/scss/theme/omarchy.scss). Unset, every corner computes to the value it was written with.
 */
export const radiusScalePlugin = (): Plugin => ({
	postcssPlugin: 'radius-scale',
	Declaration (decl) {
		if (!/^border(-(top|bottom)-(left|right))?-radius$/.test(decl.prop) || decl.source?.input.file?.includes('node_modules')) {
			return;
		};

		const value = scaleRadius(decl.value);
		if (value != decl.value) {
			decl.value = value;
		};
	},
});
