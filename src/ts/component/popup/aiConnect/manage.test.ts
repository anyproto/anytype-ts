/**
 * Manage's row actions (Change, Reveal) are buttons, not text links that look like the values next to them.
 */
import fs from 'fs';
import path from 'path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('Component/form/appGrantFields', () => ({ default: () => null }));
vi.mock('Component', () => ({ Icon: () => null }));

import AiConnectManage from './manage';
import { connection, formatDate, GRANT_ALL, noop, SPACES } from './stories.data';
import UtilString from 'Lib/util/string';

const TEXT = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../../../../json/text.json'), 'utf8'));

const props = (over: any = {}) => ({
	appName: 'ChatGPT', appId: 'chatgpt', connection: connection({ id: 'codex', appId: 'chatgpt', name: 'ChatGPT', displayTarget: '~/.codex/config.toml' }),
	access: { grant: GRANT_ALL, expireAt: 0, present: true }, spaces: SPACES, siblings: [], busy: false, apiListening: true, formatDate,
	onSaveAccess: noop, onSaveTier: noop, onReveal: noop, onReconnect: noop, onReplace: noop, onDisconnect: noop, onForget: noop, onRetry: noop,
	onRetryCheck: noop, onManual: noop, onClose: noop,
	...over,
});

/** Each row's own action: its class list and whether it is disabled */
const rowActions = (html: string): { text: string; cn: string[]; disabled: boolean }[] => {
	const rows = html.match(/<div class="manageRow">[\s\S]*?<\/div>/g) || [];

	return rows.map(row => /<button([^>]*)>([^<]*)<\/button>/.exec(row)).filter(it => it).map(m => ({
		text: m[2],
		cn: (/class="([^"]*)"/.exec(m[1])?.[1] || '').split(' ').filter(it => it),
		disabled: / disabled=""/.test(m[1]),
	}));
};

beforeEach(() => {
	vi.stubGlobal('translate', (k: string) => TEXT[k] ?? k);
	vi.stubGlobal('U', { String: UtilString });
	vi.stubGlobal('S', { Common: { getThemePath: () => '' } });
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe('Manage row actions', () => {
	test('Change (access, tool set) and Reveal are small blank buttons, not text links', () => {
		const actions = rowActions(renderToStaticMarkup(React.createElement(AiConnectManage, props())));

		expect(actions.map(it => it.text)).toEqual([ TEXT.commonChange, TEXT.commonChange, TEXT.aiConnectReveal ]);
		for (const it of actions) {
			expect(it.cn).toEqual(expect.arrayContaining([ 'button', 'blank', 'size28', 'rowAction' ]));
			expect(it.cn).not.toContain('linkButton');
			expect(it.cn).not.toContain('disabled');
			expect(it.disabled).toBe(false);
		};
	});

	test('while a call is in flight they are disabled and look it', () => {
		const actions = rowActions(renderToStaticMarkup(React.createElement(AiConnectManage, props({ busy: true }))));

		expect(actions).toHaveLength(3);
		for (const it of actions) {
			expect(it.cn).toContain('disabled');
			expect(it.disabled).toBe(true);
		};
	});
});
