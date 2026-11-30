/**
 * The AI connect sheet opens like other popups: a click outside closes it (the flow blocks that only while a call
 * is in flight, see Lib/aiConnect/close.test.ts).
 */
import { afterEach, describe, expect, test, vi } from 'vitest';

vi.mock('./aiAppsList', () => ({ default: () => null }));

import { openAiConnect } from './aiApps';

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('openAiConnect', () => {
	test('opens the sheet without blocking a click outside', () => {
		const open = vi.fn();

		vi.stubGlobal('S', { Popup: { open } });
		openAiConnect({ appId: 'chatgpt', connectionId: 'codex', view: 'manage' });

		expect(open).toHaveBeenCalledTimes(1);

		const [ id, param ] = open.mock.calls[0];

		expect(id).toBe('aiConnect');
		expect(param.data).toEqual({ appId: 'chatgpt', connectionId: 'codex', view: 'manage' });
		expect(param.preventCloseByClick).toBeFalsy();
		expect(param.preventCloseByEscape).toBeFalsy();
	});
});
