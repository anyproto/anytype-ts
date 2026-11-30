/**
 * How the AI connect sheet may close: Esc and a click outside close it in every view (Connect, Finish, Waiting,
 * Manage, manual steps), except while a call is in flight, which closing would stop midway.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { AiConnectController, closeGuard, type AiConnectPopupData } from './controller';
import * as flow from './flow';
import { isValidLinkGrant } from '../linkApprovalGrant';
import { BASE_PLAN, GRANT, installHarness, record, until, type Harness } from './testHarness';

let h: Harness;
let ui: { close: () => void; toast: (msg: any) => void };
const live: AiConnectController[] = [];

const OPEN = { preventCloseByClick: false, preventCloseByEscape: false };
const BLOCKED = { preventCloseByClick: true, preventCloseByEscape: true };

const open = async (data: AiConnectPopupData, name = 'Cursor'): Promise<AiConnectController> => {
	await flow.load();

	const ctrl = new AiConnectController(data, ui, name);

	live.push(ctrl);
	ctrl.init();
	await until(() => !ctrl.get().planLoading && !ctrl.get().manual.loading);
	if (!isValidLinkGrant(ctrl.get().form.grant)) {
		ctrl.setForm({ grant: { ...GRANT } });
	};
	return ctrl;
};

const settled = async (ctrl: AiConnectController) => {
	await until(() => !ctrl.get().busy);
	await new Promise(r => setTimeout(r, 0));
};

beforeEach(() => {
	h = installHarness();
	ui = { close: vi.fn(), toast: vi.fn() };
});

afterEach(async () => {
	for (const c of live.splice(0)) {
		await c.dispose();
	};
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	(window as any).Electron = {};
	flow.resetFlowForTests();
});

describe('closeGuard', () => {
	test('idle: Esc and a click outside both close the sheet', () => {
		expect(closeGuard({ busy: false })).toEqual(OPEN);
	});

	test('a call in flight: both are refused', () => {
		expect(closeGuard({ busy: true })).toEqual(BLOCKED);
	});
});

describe('closing the sheet per view', () => {
	test('Connect: closes while the form waits; refused while Connect delivers; closes again on the Finish view', async () => {
		const ctrl = await open({ appId: 'cursor' });

		expect(ctrl.get().view).toBe('connect');
		expect(closeGuard(ctrl.get())).toEqual(OPEN);

		const held = h.main.holdNext('aiConnectApply');

		ctrl.submit();
		await until(() => h.calls('aiConnectApply').length == 1);
		expect(ctrl.get()).toMatchObject({ view: 'finish', phase: 'delivering' });
		expect(closeGuard(ctrl.get())).toEqual(BLOCKED);

		held.resolve();
		await settled(ctrl);
		expect(ctrl.get()).toMatchObject({ view: 'finish', phase: 'step' });
		expect(closeGuard(ctrl.get())).toEqual(OPEN);
	});

	test('Waiting: an unconfirmed CLI write closes while Anytype waits for it', async () => {
		h.main.m.plans['claude-code'] = { ...BASE_PLAN, appId: 'claude-code', method: 'cli', nextStep: 'newSession' };
		h.main.m.apply = (p: any) => {
			const rec = record({ id: 'claude-code', appId: 'claude-code', appHash: p.appHash, method: 'cli', nextStep: 'newSession', unconfirmed: [ { appHash: p.appHash, running: true } ] });

			h.main.m.records.set('claude-code', rec);
			return { ok: false, unconfirmed: true, error: { stage: 'cli', category: 'timeout' }, connection: h.main.view(rec) };
		};

		const ctrl = await open({ appId: 'claude-code' }, 'Claude Code');

		ctrl.submit();
		await until(() => ctrl.get().phase == 'unconfirmed');
		expect(ctrl.get().busy).toBe(false);
		expect(closeGuard(ctrl.get())).toEqual(OPEN);
	});

	test('Manage: closes while showing the connection; refused while a tool set change saves', async () => {
		h.heart.add('hash-old');
		h.existing();

		const ctrl = await open({ appId: 'cursor', connectionId: 'cursor', view: 'manage' });

		expect(ctrl.get().view).toBe('manage');
		expect(closeGuard(ctrl.get())).toEqual(OPEN);

		const held = h.main.holdNext('aiConnectUpdate');
		const saving = ctrl.saveTier('small');

		expect(closeGuard(ctrl.get())).toEqual(BLOCKED);

		held.resolve();
		await saving;
		await settled(ctrl);
		expect(closeGuard(ctrl.get())).toEqual(OPEN);
	});

	test('manual steps: close while the steps are shown', async () => {
		const ctrl = await open({ appId: 'cursor', view: 'manual' });

		expect(ctrl.get().view).toBe('manual');
		expect(closeGuard(ctrl.get())).toEqual(OPEN);
	});
});
