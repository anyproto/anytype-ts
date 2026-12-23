import fs from 'fs';
import path from 'path';
import type { WindowButton, WindowButtons, WindowChromeDesktop } from '../../../src/ts/interface/windowChrome';

/** Colors read from an Omarchy colors.toml. Older themes have no mode and none of the optional shades */
export interface OmarchyPalette {
	mode?: 'light' | 'dark';
	accent: string;
	background: string;
	foreground: string;
	lighter_background?: string;
	red?: string;
};

export interface OmarchyColors {
	theme: '' | 'dark';
	colors: Record<string, string>;
	graph: Record<string, string>;
};

/** Under the home folder. Omarchy moved the second to the first */
const OMARCHY_DIRS = [ '.local/state/omarchy/current', '.config/omarchy/current' ];

const HEX = /^#[\da-f]{6}$/i;
const BLACK = '#000000';
const WHITE = '#ffffff';

/** What a fill must reach, under white text and on the page */
const FILL_CONTRAST = 3;

/** The smallest zoom that is still readable, the limit for fitting a page into a narrow tile */
const MIN_FIT = 0.67;

/** XDG_CURRENT_DESKTOP is a colon-separated list, most specific first: ubuntu:GNOME, pop:GNOME, KDE */
const hasDesktop = (current: string, name: string): boolean => {
	return String(current || '').toLowerCase().split(':').includes(name);
};

/** The desktop whose title bar the app draws, null where windows look as they always did */
export const detectDesktop = (current: string, hasOmarchy: boolean): WindowChromeDesktop | null => {
	if (hasDesktop(current, 'hyprland') && hasOmarchy) {
		return 'omarchy';
	};
	if (hasDesktop(current, 'gnome')) {
		return 'gnome';
	};
	if (hasDesktop(current, 'kde')) {
		return 'kde';
	};
	return null;
};

/** The compositor gives a tiled window its tile's size, whatever minimum it asked for */
export const isTilingCompositor = (current: string): boolean => {
	return hasDesktop(current, 'hyprland') || hasDesktop(current, 'sway');
};

/**
 * The folder holding the current Omarchy theme. Prefers the one that has a theme in it, a theme switch
 * removes and renames that folder, so a start in between still finds the parent to watch.
 */
export const findOmarchyDir = (home: string): string => {
	const dirs = OMARCHY_DIRS.map(it => path.join(home, it));
	const isDir = (p: string): boolean => {
		try { return fs.statSync(p).isDirectory(); } catch (e) { return false; };
	};

	return dirs.find(it => isDir(path.join(it, 'theme'))) || dirs.find(isDir) || '';
};

/**
 * GTK's gtk-decoration-layout: `appmenu:minimize,maximize,close`, the colon separates start from end.
 * In an RTL locale GTK mirrors its title bar while the tab strip stays LTR, so the sides swap here.
 */
export const parseButtons = (layout: string, isRtl: boolean): WindowButtons => {
	const seen = new Set<string>();
	const side = (names: string): WindowButton[] => {
		return String(names || '').split(',').map(it => it.trim()).filter(it => {
			if (![ 'minimize', 'maximize', 'close' ].includes(it) || seen.has(it)) {
				return false;
			};

			seen.add(it);
			return true;
		}) as WindowButton[];
	};

	const [ start, end ] = String(layout || '').replace(/^['"\s]+|['"\s]+$/g, '').split(':');
	const left = side(start);
	const right = side(end);

	return isRtl ? { left: right.reverse(), right: left.reverse() } : { left, right };
};

/** The value of gtk-decoration-layout in a GTK settings.ini, where Plasma writes KWin's button order */
export const parseGtkLayout = (text: string): string => {
	const match = String(text || '').match(/^\s*gtk-decoration-layout\s*=\s*(.*?)\s*$/m);
	return match ? match[1] : '';
};

/**
 * The file is flat `name = "value"` lines. Null without the three colors every theme has, so a half-written
 * file never strips the app of its own.
 */
export const parsePalette = (text: string): OmarchyPalette | null => {
	const values: Record<string, string> = {};

	for (const line of String(text || '').split('\n')) {
		// Nothing after the first table header belongs to the palette
		if (/^\s*\[/.test(line)) {
			break;
		};

		const match = line.match(/^\s*([\w-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/);
		if (match) {
			values[match[1]] = match[2] ?? match[3];
		};
	};

	const color = (key: string): string => HEX.test(values[key] || '') ? values[key].toLowerCase() : '';
	const [ accent, background, foreground ] = [ 'accent', 'background', 'foreground' ].map(color);

	if (!accent || !background || !foreground) {
		return null;
	};

	const ret: OmarchyPalette = { accent, background, foreground };

	if ((values.mode == 'light') || (values.mode == 'dark')) {
		ret.mode = values.mode;
	};
	if (color('lighter_background')) {
		ret.lighter_background = color('lighter_background');
	};
	if (color('red')) {
		ret.red = color('red');
	};
	return ret;
};

const rgb = (hex: string): number[] => [ 1, 3, 5 ].map(i => parseInt(hex.slice(i, i + 2), 16));

/** `share` of `over` painted on `under`, as one solid color */
const mix = (over: string, under: string, share: number): string => {
	const b = rgb(under);
	return '#' + rgb(over).map((v, i) => Math.round(v * share + b[i] * (1 - share)).toString(16).padStart(2, '0')).join('');
};

const alpha = (hex: string, opacity: number): string => `rgba(${rgb(hex).join(', ')}, ${opacity})`;

/** WCAG relative luminance */
const luminance = (hex: string): number => {
	const [ r, g, b ] = rgb(hex).map(it => {
		const c = it / 255;
		return (c <= 0.04045) ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

export const contrast = (a: string, b: string): number => {
	const [ dark, light ] = [ luminance(a), luminance(b) ].sort((x, y) => x - y);
	return (light + 0.05) / (dark + 0.05);
};

/**
 * Buttons put white text on the accent and on red, and pages draw both as links and error text. Many Omarchy
 * accents are pastels that white disappears on: those are darkened until it reads, and a color too close to a
 * dark page is lightened. White wins where a page leaves no room for both.
 */
export const readableFill = (color: string, page: string): string => {
	const shades = [ BLACK, WHITE ]
		.flatMap(end => Array.from({ length: 26 }, (_, i) => mix(color, end, 1 - i * 0.04)))
		.filter(it => contrast(it, WHITE) >= FILL_CONTRAST);

	return shades.find(it => contrast(it, page) >= FILL_CONTRAST) || shades[0] || BLACK;
};

/**
 * An Omarchy theme as the app's own CSS variables (src/scss/_vars.scss). Shares follow the distance each of the
 * app's shades keeps between its text and its page. Tag and spectrum colors stay the app's.
 */
export const omarchyColors = (palette: OmarchyPalette): OmarchyColors => {
	const { accent, background: bg, foreground: fg } = palette;
	const isDark = palette.mode ? (palette.mode == 'dark') : (luminance(bg) <= luminance(fg));
	const line = palette.lighter_background || mix(fg, bg, 0.12);
	const fill = readableFill(accent, bg);
	const secondary = mix(fg, bg, 0.6);
	const control = mix(fg, bg, 0.4);

	const colors: Record<string, string> = {
		'--color-text-primary': fg,
		'--color-text-primary-20': alpha(fg, 0.2),
		'--color-text-primary-70': alpha(fg, 0.75),
		'--color-text-secondary': secondary,
		'--color-text-secondary-transparent': alpha(fg, 0.6),
		'--color-text-tertiary': mix(fg, bg, 0.35),
		'--color-text-inversion': bg,

		'--color-shape-primary': line,
		'--color-shape-secondary': mix(fg, bg, 0.09),
		'--color-shape-tertiary': mix(fg, bg, 0.06),
		'--color-shape-highlight-dark': alpha(fg, 0.11),
		'--color-shape-highlight-medium': alpha(fg, 0.05),
		'--color-shape-highlight-light': alpha(fg, 0.03),
		'--color-shape-highlight-light-solid': mix(fg, bg, 0.035),

		'--color-control-accent': mix(fg, bg, 0.94),
		'--color-control-active': control,
		'--color-control-inactive': mix(fg, bg, 0.2),

		'--color-icon': mix(fg, bg, 0.55),
		'--color-icon-hover': fg,

		'--color-bg-primary': bg,
		'--color-bg-primary-90': alpha(bg, 0.9),
		'--color-bg-secondary': mix(fg, bg, 0.01),
		'--color-bg-loader': alpha(bg, 0.7),

		'--color-system-accent-125': mix(fill, BLACK, 0.9),
		'--color-system-accent-100': fill,
		'--color-system-accent-50': mix(accent, bg, 0.7),
		'--color-system-accent-25': mix(accent, bg, 0.5),
		'--color-system-highlight': alpha(accent, 0.15),
		'--color-system-selection': alpha(accent, 0.25),
		'--color-system-drop-zone': alpha(accent, 0.25),
	};

	if (palette.red) {
		colors['--color-system-destructive-100'] = readableFill(palette.red, bg);
		colors['--color-system-destructive-50'] = mix(palette.red, bg, 0.4);
		colors['--color-system-destructive-25'] = mix(palette.red, bg, 0.2);
	};

	return {
		theme: isDark ? 'dark' : '',
		colors,
		graph: {
			bg,
			link: mix(fg, bg, 0.2),
			arrow: control,
			node: isDark ? secondary : control,
			text: isDark ? secondary : control,
			muted: secondary,
			selected: accent,
		},
	};
};

/**
 * The zoom factor for a page in a window `width` wide: the app's own, or less where the page would come out
 * under the width its layout needs, down to the last readable step.
 */
export const fitZoom = (factor: number, width: number, minWidth: number): number => {
	if (!width || (width / factor >= minWidth)) {
		return factor;
	};
	return Math.min(factor, Math.max(MIN_FIT, width / minWidth));
};
