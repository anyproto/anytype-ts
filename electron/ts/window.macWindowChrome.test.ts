import { beforeEach, describe, expect, it, vi } from 'vitest';

const platform = vi.hoisted(() => ({ macos: true, windows: false, linux: false, development: false }));
const config = vi.hoisted(() => ({ alwaysShowTabs: false }));

vi.mock('electron', () => ({ app: { on: vi.fn() }, BrowserWindow: class {}, WebContentsView: class {}, nativeImage: {}, dialog: {}, ipcMain: { on: vi.fn() } }));
vi.mock('electron-util', () => ({ is: platform, fixPathForAsarUnpack: (p: string) => p }));
vi.mock('electron-window-state', () => ({ default: vi.fn() }));
vi.mock('@electron/remote/main', () => ({ enable: vi.fn() }));
vi.mock('./api', () => ({ default: {} }));
vi.mock('./config', () => ({ default: { config } }));
vi.mock('./update', () => ({ default: {} }));
vi.mock('./menu', () => ({ default: {} }));
vi.mock('./safeStorage', () => ({ getSafeStorage: vi.fn() }));
vi.mock('./lib/trustedUrl', () => ({ getExternalUrl: vi.fn() }));
vi.mock('./util', () => ({
	default: {
		getPort: () => '',
		getActiveView: (win: any) => win.views.find((view: any) => view.id == win.activeTabId),
		send: vi.fn(),
		sendToAllTabs: vi.fn(),
	},
}));

import WindowManager from './window';

const view = (id: string, factor: number) => ({
	id, data: {}, setBounds: vi.fn(),
	webContents: { isDestroyed: () => false, getZoomFactor: () => factor },
});

const makeWindow = () => ({
	views: [view('first', 1 / 1.2)], activeTabId: 'first',
	isDestroyed: () => false, isFullScreen: () => false, isQuickSearch: false, isApproval: false,
	getContentBounds: () => ({ x: 0, y: 0, width: 900, height: 600 }),
	webContents: { isDestroyed: () => false, getZoomFactor: () => 1 },
	getWindowButtonPosition: vi.fn(() => ({ x: 12, y: 19 })), setWindowButtonPosition: vi.fn(),
});

describe('macOS native window buttons', () => {
	beforeEach(() => {
		platform.macos = true;
		config.alwaysShowTabs = false;
	});

	it('tracks the active editor while the tab strip is hidden', () => {
		const win = makeWindow();
		WindowManager.updateMacWindowButtons(win as any);
		expect(win.setWindowButtonPosition).toHaveBeenCalledWith({ x: 12, y: 15 });

		win.getWindowButtonPosition.mockReturnValue({ x: 12, y: 15 });
		WindowManager.updateMacWindowButtons(win as any);
		expect(win.setWindowButtonPosition).toHaveBeenCalledTimes(1);
	});

	it('returns to the separate tab strip when a second tab opens and realigns after it closes', () => {
		const win = makeWindow();
		win.getWindowButtonPosition.mockReturnValue({ x: 12, y: 15 });
		win.views.push(view('second', 1.2));
		WindowManager.updateTabBarVisibility(win as any);
		expect(win.setWindowButtonPosition).toHaveBeenLastCalledWith({ x: 12, y: 19 });
		expect(win.views[0].setBounds).toHaveBeenLastCalledWith({ x: 0, y: 52, width: 900, height: 548 });

		win.getWindowButtonPosition.mockReturnValue({ x: 12, y: 19 });
		win.views.pop();
		WindowManager.updateTabBarVisibility(win as any);
		expect(win.setWindowButtonPosition).toHaveBeenLastCalledWith({ x: 12, y: 15 });
		expect(win.views[0].setBounds).toHaveBeenLastCalledWith({ x: 0, y: 0, width: 900, height: 600 });
	});

	it('uses the tab strip zoom when always-show-tabs is enabled', () => {
		const win = makeWindow();
		config.alwaysShowTabs = true;
		win.webContents.getZoomFactor = () => 1.2;
		WindowManager.updateMacWindowButtons(win as any);
		expect(win.setWindowButtonPosition).toHaveBeenCalledWith({ x: 12, y: 24 });
	});

	it('leaves fullscreen, auxiliary and non-macOS windows alone', () => {
		const win = makeWindow();
		for (const overrides of [ { isFullScreen: () => true }, { isQuickSearch: true }, { isApproval: true }, { isDestroyed: () => true } ]) {
			WindowManager.updateMacWindowButtons({ ...win, ...overrides } as any);
		};
		platform.macos = false;
		WindowManager.updateMacWindowButtons(win as any);
		expect(win.setWindowButtonPosition).not.toHaveBeenCalled();
	});
});
