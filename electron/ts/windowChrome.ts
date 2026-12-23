import { app } from 'electron';
import { is } from 'electron-util';
import { execFile, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import ConfigManager from './config';
import {
	detectDesktop, findOmarchyDir, isTilingCompositor, omarchyColors, parseButtons, parseGtkLayout, parsePalette,
	OmarchyColors,
} from './lib/windowChrome';
import type { WindowButtons, WindowChrome, WindowChromeDesktop } from '../../src/ts/interface/windowChrome';

const STRIP_HEIGHT = 52;
const STRIP_HEIGHT_OMARCHY = 36;

// A theme switch removes the theme folder and renames the next one into its place
const THEME_DELAY = 150;
const THEME_RETRY = 1000;

const GSETTINGS = [ 'get', 'org.gnome.desktop.wm.preferences', 'button-layout' ];

const DEFAULT_LAYOUT: Record<WindowChromeDesktop, string> = {
	omarchy: '',
	gnome: ':close',
	kde: ':minimize,maximize,close',
};

/**
 * The tab strip as the window's title bar on Omarchy, GNOME and KDE, and the colors of the Omarchy theme.
 * Manages nothing on other systems: every method then answers "as before".
 */
class WindowChromeManager {

	desktop: WindowChromeDesktop | null = null;
	/** Fixed for the run: a live window can't get its title bar back */
	drawsTitleBar = false;
	buttons: WindowButtons = { left: [], right: [] };
	omarchy: OmarchyColors | null = null;
	omarchyDir = '';
	timeout: ReturnType<typeof setTimeout> | null = null;
	onChange: (() => void) | null = null;

	/** Runs once the config is loaded and before the first window */
	init (onChange: () => void): void {
		if (!is.linux) {
			return;
		};

		this.omarchyDir = findOmarchyDir(app.getPath('home'));
		this.desktop = detectDesktop(process.env.XDG_CURRENT_DESKTOP, !!this.omarchyDir);

		if (!this.desktop) {
			return;
		};

		const { config } = ConfigManager;

		this.onChange = onChange;
		this.drawsTitleBar = (this.desktop == 'omarchy') || !config.systemTitleBar;

		// The main menu button replaces the menu bar. The config stores its default along with everything else, so
		// a stored `true` is no choice until the menu bar has been hidden here once
		if (!config.menuBarMoved) {
			ConfigManager.set({ showMenuBar: false, menuBarMoved: true });
		};

		if (this.desktop == 'omarchy') {
			this.omarchy = this.readOmarchy();
			this.watchOmarchy();
		} else {
			this.setLayout(this.readLayoutSync());
			app.on('browser-window-focus', () => this.updateLayout());
		};
	};

	isManaged (): boolean {
		return this.desktop !== null;
	};

	/** The compositor sizes windows by tile, so they ask for no minimum and their pages zoom out to fit */
	isTiling (): boolean {
		return is.linux && isTilingCompositor(process.env.XDG_CURRENT_DESKTOP);
	};

	useColors (): boolean {
		return (this.desktop == 'omarchy') && !!this.omarchy && (ConfigManager.config.omarchyColors !== false);
	};

	useStyle (): boolean {
		return (this.desktop == 'omarchy') && (ConfigManager.config.omarchyStyle !== false);
	};

	/** The theme the Omarchy colors need, null while the app wears its own */
	getTheme (): '' | 'dark' | null {
		return this.useColors() ? this.omarchy.theme : null;
	};

	getBgColor (): string {
		return this.useColors() ? this.omarchy.colors['--color-bg-primary'] : '';
	};

	getStripHeight (): number {
		return this.useStyle() ? STRIP_HEIGHT_OMARCHY : STRIP_HEIGHT;
	};

	/** Options of a window whose title bar is the strip. GNOME and KDE windows keep the shadow and corners Electron draws */
	getWindowParam (): Partial<Electron.BrowserWindowConstructorOptions> {
		if (!this.drawsTitleBar) {
			return {};
		};

		const ret: Partial<Electron.BrowserWindowConstructorOptions> = { frame: false, titleBarStyle: 'default' };

		if (this.desktop == 'omarchy') {
			ret.hasShadow = false;
			ret.roundedCorners = false;
		};
		return ret;
	};

	/** What the pages draw, null where they look as they always did */
	getState (): WindowChrome | null {
		if (!this.desktop) {
			return null;
		};

		const useColors = this.useColors();

		return {
			desktop: this.desktop,
			stripHeight: this.getStripHeight(),
			drawsTitleBar: this.drawsTitleBar,
			systemTitleBar: !!ConfigManager.config.systemTitleBar,
			buttons: ((this.desktop != 'omarchy') && this.drawsTitleBar) ? this.buttons : { left: [], right: [] },
			hasColors: !!this.omarchy,
			useColors,
			useStyle: this.useStyle(),
			theme: this.getTheme(),
			colors: useColors ? this.omarchy.colors : null,
			graph: useColors ? this.omarchy.graph : null,
		};
	};

	private readOmarchy (): OmarchyColors | null {
		try {
			const palette = parsePalette(fs.readFileSync(path.join(this.omarchyDir, 'theme', 'colors.toml'), 'utf8'));
			return palette ? omarchyColors(palette) : null;
		} catch (e) {
			return null;
		};
	};

	private watchOmarchy (): void {
		try {
			fs.watch(this.omarchyDir, () => this.scheduleOmarchy(THEME_DELAY, true)).on('error', (e: Error) => {
				console.error('[WindowChrome] theme watcher failed:', e.message);
			});
		} catch (e) {
			console.error('[WindowChrome] could not watch the Omarchy theme:', (e as Error).message);
		};
	};

	private scheduleOmarchy (delay: number, canRetry: boolean): void {
		clearTimeout(this.timeout);
		this.timeout = setTimeout(() => {
			const next = this.readOmarchy();

			// Between the two halves of a switch there is no theme, only one that stays away is gone
			if (!next && canRetry) {
				this.scheduleOmarchy(THEME_RETRY, false);
				return;
			};

			if (JSON.stringify(next) != JSON.stringify(this.omarchy)) {
				this.omarchy = next;
				this.onChange?.();
			};
		}, delay);
	};

	/** Plasma writes KWin's button order here, GNOME has it only where the user set it by hand */
	private readGtkLayout (): string {
		const dir = process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config');

		try {
			return parseGtkLayout(fs.readFileSync(path.join(dir, 'gtk-3.0', 'settings.ini'), 'utf8'));
		} catch (e) {
			return '';
		};
	};

	private readLayoutSync (): string {
		if (this.desktop == 'gnome') {
			try {
				return execFileSync('gsettings', GSETTINGS, { encoding: 'utf8', timeout: 1000, stdio: [ 'ignore', 'pipe', 'ignore' ] });
			} catch (e) {};
		};
		return this.readGtkLayout();
	};

	/** The setting changes in another window, so coming back to this one is when to look */
	private updateLayout (): void {
		const onLayout = (layout: string) => {
			if (this.setLayout(layout)) {
				this.onChange?.();
			};
		};

		if (this.desktop == 'gnome') {
			execFile('gsettings', GSETTINGS, { encoding: 'utf8', timeout: 1000 }, (error, stdout) => onLayout(error ? this.readGtkLayout() : stdout));
		} else {
			onLayout(this.readGtkLayout());
		};
	};

	private setLayout (layout: string): boolean {
		const next = parseButtons(String(layout || '').trim() || DEFAULT_LAYOUT[this.desktop], this.isRtl());
		const isChanged = JSON.stringify(next) != JSON.stringify(this.buttons);

		this.buttons = next;
		return isChanged;
	};

	private isRtl (): boolean {
		return [ 'ar', 'fa', 'he', 'ur', 'yi' ].includes(app.getLocale().split('-')[0]);
	};

};

export default new WindowChromeManager();
