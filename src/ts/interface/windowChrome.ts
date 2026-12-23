/** Linux desktops whose title bar the app draws itself (electron/ts/windowChrome.ts) */
export type WindowChromeDesktop = 'omarchy' | 'gnome' | 'kde';

export type WindowButton = 'minimize' | 'maximize' | 'close';

export interface WindowButtons {
	left: WindowButton[];
	right: WindowButton[];
};

/** What the tab strip and the pages need to look like the desktop around them, null on every other system */
export interface WindowChrome {
	desktop: WindowChromeDesktop;
	/** Height of the tab strip, which is the title bar */
	stripHeight: number;
	/** The strip draws the window buttons: this run's windows have no title bar of the desktop's own */
	drawsTitleBar: boolean;
	/** The saved choice, applied on the next start (GNOME and KDE) */
	systemTitleBar: boolean;
	buttons: WindowButtons;
	/** An Omarchy theme with readable colors is there to wear */
	hasColors: boolean;
	/** The two Omarchy switches in Settings */
	useColors: boolean;
	useStyle: boolean;
	/** Theme the Omarchy colors were made for, null while the app wears its own */
	theme: '' | 'dark' | null;
	/** CSS variables of the Omarchy theme, null while the app wears its own */
	colors: Record<string, string> | null;
	/** Colors of the canvas graph, which does not read CSS variables */
	graph: Record<string, string> | null;
};
