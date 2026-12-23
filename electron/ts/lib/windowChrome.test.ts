import fs from 'fs';
import os from 'os';
import path from 'path';
import { describe, it, expect, afterEach } from 'vitest';
import {
	contrast, detectDesktop, findOmarchyDir, fitZoom, isTilingCompositor, omarchyColors, parseButtons, parseGtkLayout,
	parsePalette, readableFill,
} from './windowChrome';
import { radiusScalePlugin, scaleRadius } from '../../../vite.radius-scale';

const HORSE = `
# Year of the Horse: jade palette
mode = "dark"

accent = "#8bcbb1"
background = "#142620"
lighter_background = "#203b31"
foreground = "#dfede5"
red = "#d88d91"
`;

describe('detectDesktop', () => {
	it.each([
		[ 'Hyprland', true, 'omarchy' ],
		[ 'Hyprland', false, null ],
		[ 'ubuntu:GNOME', false, 'gnome' ],
		[ 'pop:GNOME', true, 'gnome' ],
		[ 'KDE', false, 'kde' ],
		[ 'XFCE', true, null ],
		[ 'sway', true, null ],
		[ '', true, null ],
		[ undefined, true, null ],
	])('%s, Omarchy theme: %s → %s', (current, hasOmarchy, desktop) => {
		expect(detectDesktop(current, hasOmarchy)).toBe(desktop);
	});

	it('knows the compositors that tile', () => {
		expect(isTilingCompositor('Hyprland')).toBe(true);
		expect(isTilingCompositor('sway')).toBe(true);
		expect(isTilingCompositor('GNOME')).toBe(false);
	});
});

describe('findOmarchyDir', () => {
	let home = '';

	const mkdir = (dir: string) => fs.mkdirSync(path.join(home, dir), { recursive: true });

	afterEach(() => fs.rmSync(home, { recursive: true, force: true }));

	it('prefers the folder with a theme, falls back to one that is mid-switch', () => {
		home = fs.mkdtempSync(path.join(os.tmpdir(), 'omarchy-'));
		expect(findOmarchyDir(home)).toBe('');

		mkdir('.local/state/omarchy/current');
		expect(findOmarchyDir(home)).toBe(path.join(home, '.local/state/omarchy/current'));

		mkdir('.config/omarchy/current/theme');
		expect(findOmarchyDir(home)).toBe(path.join(home, '.config/omarchy/current'));

		mkdir('.local/state/omarchy/current/theme');
		expect(findOmarchyDir(home)).toBe(path.join(home, '.local/state/omarchy/current'));
	});
});

describe('parseButtons', () => {
	it.each([
		[ `'appmenu:close'\n`, [], [ 'close' ] ],
		[ 'appmenu:minimize,maximize,close', [], [ 'minimize', 'maximize', 'close' ] ],
		[ 'close,minimize:icon', [ 'close', 'minimize' ], [] ],
		[ 'close:close,maximize', [ 'close' ], [ 'maximize' ] ],
		[ 'close', [ 'close' ], [] ],
		[ 'appmenu:', [], [] ],
		[ '', [], [] ],
	])('%s', (layout, left, right) => {
		expect(parseButtons(layout, false)).toEqual({ left, right });
	});

	it('mirrors the sides in an RTL locale', () => {
		expect(parseButtons('appmenu:minimize,close', true)).toEqual({ left: [ 'close', 'minimize' ], right: [] });
	});

	it('reads the layout Plasma writes for GTK', () => {
		expect(parseGtkLayout('[Settings]\ngtk-font-name=Noto\ngtk-decoration-layout=icon:minimize,close\n')).toBe('icon:minimize,close');
		expect(parseGtkLayout('[Settings]\n')).toBe('');
	});
});

describe('parsePalette', () => {
	it('reads the colors it needs', () => {
		expect(parsePalette(HORSE)).toEqual({
			mode: 'dark',
			accent: '#8bcbb1',
			background: '#142620',
			foreground: '#dfede5',
			lighter_background: '#203b31',
			red: '#d88d91',
		});
	});

	it('is no theme without the three colors every theme has', () => {
		expect(parsePalette(HORSE.replace(/^accent.*$/m, ''))).toBeNull();
		expect(parsePalette(HORSE.replace('#142620', 'green'))).toBeNull();
		expect(parsePalette('')).toBeNull();
	});

	it('ignores keys under a table', () => {
		expect(parsePalette(`[other]${HORSE}`)).toBeNull();
	});
});

describe('omarchyColors', () => {
	it('wears the theme in its own mode', () => {
		const { theme, colors, graph } = omarchyColors(parsePalette(HORSE));

		expect(theme).toBe('dark');
		expect(colors['--color-bg-primary']).toBe('#142620');
		expect(colors['--color-text-primary']).toBe('#dfede5');
		expect(colors['--color-shape-primary']).toBe('#203b31');
		expect(graph.bg).toBe('#142620');
	});

	it('tells the mode of older themes from their colors', () => {
		const base = { accent: '#1e66f5' };

		expect(omarchyColors({ ...base, background: '#eff1f5', foreground: '#4c4f69' }).theme).toBe('');
		expect(omarchyColors({ ...base, background: '#1a1b26', foreground: '#a9b1d6' }).theme).toBe('dark');
	});

	it('keeps the red of the app without one in the theme', () => {
		const { colors } = omarchyColors({ accent: '#1e66f5', background: '#1a1b26', foreground: '#a9b1d6' });
		expect(colors['--color-system-destructive-100']).toBeUndefined();
	});

	it('only sets variables the stylesheet has', () => {
		const root = path.join(__dirname, '../../../src/scss');
		const scss = [ '_vars.scss', 'theme/dark/common.scss' ].map(it => fs.readFileSync(path.join(root, it), 'utf8')).join('\n');

		for (const key of Object.keys(omarchyColors(parsePalette(HORSE)).colors)) {
			expect(scss).toContain(`${key}:`);
		};
	});

	it('makes a fill white reads on', () => {
		for (const color of [ '#8bcbb1', '#ffffff', '#000000', '#f5e0dc', '#7aa2f7', '#fabd2f' ]) {
			for (const page of [ '#142620', '#000000', '#ffffff', '#808080' ]) {
				expect(contrast(readableFill(color, page), '#ffffff')).toBeGreaterThanOrEqual(3);
			};
		};
	});
});

describe('fitZoom', () => {
	it.each([
		[ 1, 1440, 1 ],
		[ 1, 640, 1 ],
		[ 1, 512, 0.8 ],
		[ 1, 300, 0.67 ],
		[ 1.44, 700, 700 / 640 ],
		[ 0.5, 300, 0.5 ],
		[ 1, 0, 1 ],
	])('zoom %s in %spx → %s', (factor, width, expected) => {
		expect(fitZoom(factor, width, 640)).toBeCloseTo(expected);
	});
});

describe('scaleRadius', () => {
	it.each([
		[ '8px', 'calc(8px * var(--radius-scale, 1))' ],
		[ '0px 8px', '0px calc(8px * var(--radius-scale, 1))' ],
		[ '50%', '50%' ],
		[ '100px', '100px' ],
		[ 'inherit', 'inherit' ],
		[ 'calc(4px + 1px)', 'calc(4px + 1px)' ],
	])('%s', (value, expected) => {
		expect(scaleRadius(value)).toBe(expected);
	});

	it('touches corners only, and none of a package', () => {
		const run = (prop: string, value: string, file: string) => {
			const decl: any = { prop, value, source: { input: { file } } };
			(radiusScalePlugin() as any).Declaration(decl);
			return decl.value;
		};

		expect(run('border-radius', '8px', '/app/src/scss/common.scss')).toContain('--radius-scale');
		expect(run('border-top-left-radius', '8px', '/app/src/scss/common.scss')).toContain('--radius-scale');
		expect(run('padding', '8px', '/app/src/scss/common.scss')).toBe('8px');
		expect(run('border-radius', '8px', '/app/node_modules/x/x.css')).toBe('8px');
	});
});
