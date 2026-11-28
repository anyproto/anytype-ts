/**
 * Electron 45: `clipboard.readText()` and `writeText()` return promises (only `clear()` is synchronous, and it is
 * never used: it would erase what the user copied after the key). The guarded copy (clipboard.ts) and the service
 * around it (index.ts): a refused write, the deadline, overlapping copies, a clear racing a copy, quit and logout.
 */
import { describe, expect, test, vi } from 'vitest';

vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => '/nonexistent', getAppPath: () => '/nonexistent', getVersion: () => '0.0.0', getFileIcon: vi.fn(), getApplicationInfoForProtocol: vi.fn() }, shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() }, clipboard: { readText: vi.fn(), writeText: vi.fn() } }));
vi.mock('electron-util', () => ({ fixPathForAsarUnpack: (p: string) => p }));
vi.mock('./probe', async original => ({ ...(await original<typeof import('./probe')>()), probe: vi.fn(async () => ({ ok: true })) }));

import { AiConnectService } from './index';
import { FORWARDER_FILES, KEY_A, KEY_B, MCP_DIR, applyParam, mac, service } from './testKit';
import { CLIPBOARD_TTL_MS, SecretClipboard, type SecretOwner } from './clipboard';
import type { FakeEnv } from './testEnv';

const DIR = '/Users/me/Library/Application Support/Claude';
const OWNER_A: SecretOwner = { accountId: 'acc-a', connectionId: 'claude-desktop' };
const OWNER_B: SecretOwner = { accountId: 'acc-a', appHash: 'hash-other' };
const USER_TEXT = 'the user\'s own text';

/** A Mac with Claude Desktop (stopped); Claude opens whatever it is asked to */
const machine = () => {
	const env = mac({
		apps: [ 'Claude', 'Cursor' ], dirs: [ DIR ],
		files: { ...FORWARDER_FILES, [`${MCP_DIR}/Anytype.mcpb`]: 'zip' },
		run: call => (call.file == '/usr/bin/open') ? { code: 0, stdout: '' } : null,
	});
	let now = 1000;

	env.listProcesses = async () => [];
	env.now = () => now;
	return { env, svc: service(env), later: (ms: number) => { now += ms; } };
};

const bundle = (over: Record<string, any> = {}) => applyParam({ appId: 'claude-desktop', route: 'stdio', name: 'Claude Desktop', method: 'package', tier: 'full', recommendedTier: 'full', ...over });

interface Op { kind: 'read' | 'write'; text?: string; go: (fail: boolean) => void };

/**
 * A slow clipboard: every read and write waits until the test lets it go. A write lands when it is let go (or is
 * refused); a read answers what the clipboard holds then, or (`readAt: 'call'`) what it held when it was called
 */
const gated = (env: FakeEnv, readAt: 'call' | 'release' = 'release') => {
	const ops: Op[] = [];

	env.clipboardRead = () => {
		const held = env.clip.text;

		return new Promise<string>(resolve => ops.push({ kind: 'read', go: () => resolve((readAt == 'call') ? held : env.clip.text) }));
	};
	env.clipboardWrite = text => new Promise<void>((resolve, reject) => ops.push({
		kind: 'write', text, go: fail => {
			if (fail) {
				reject(new Error('refused'));
				return;
			};
			env.clip.text = text;
			env.clip.writes.push(text);
			resolve();
		},
	}));

	return {
		/** What is waiting, in order: `read` or `write:<text>` */
		waiting: (): string[] => ops.map(op => (op.kind == 'read') ? 'read' : `write:${op.text}`),
		/** Lets the first waiting call of that kind (and text) go, then runs everything it started */
		go: async (what: string, fail = false): Promise<void> => {
			const i = ops.findIndex(op => ((op.kind == 'read') ? 'read' : `write:${op.text}`) == what);

			expect(i, `${what} is waiting`).toBeGreaterThanOrEqual(0);

			const [ op ] = ops.splice(i, 1);

			op.go(fail);
			await env.flush();
		},
	};
};

/** A SecretClipboard on a fake clipboard with a clock the test moves */
const unit = () => {
	const { env, later } = machine();

	return { env, later, clip: new SecretClipboard() };
};

describe('E45: the guarded copy on an asynchronous clipboard', () => {
	test('E45: a refused write — copy is false, nothing is recorded, no deadline is armed; the earlier copy keeps its own', async () => {
		const { env, clip } = unit();

		expect(await clip.copy(env, KEY_A, OWNER_A)).toBe(true);
		env.clipboardWrite = async () => {
			throw new Error('refused');
		};
		expect(await clip.copy(env, KEY_B, OWNER_B)).toBe(false);
		expect(clip.owner()).toEqual(OWNER_A);
		expect(env.clip.timers).toHaveLength(1);
		expect(env.clip.text).toBe(KEY_A);
	});

	test('E45: a rejected write through the service — apply says copyFailed, the row has no keyCopied, Copy key is { ok: false }', async () => {
		const { env, svc } = machine();

		env.clipboardWrite = async () => {
			throw new Error('refused');
		};

		const res: any = await svc.apply(bundle());

		expect(res).toMatchObject({ ok: true, copyFailed: true, connection: { appHash: 'hash-a1' } });
		expect(res.connection.keyCopied).toBeUndefined();
		expect(await svc.copySecret({ accountId: 'acc-a', connectionId: 'claude-desktop', text: KEY_A })).toEqual({ ok: false });

		const row = (await svc.check({ accountId: 'acc-a', apiListening: true, port: 31009, keys: null }) as any).connections[0];

		expect(row.keyCopied).toBeUndefined();
		expect(env.clip.timers).toEqual([]);
	});

	test('E45: the deadline clear empties a clipboard that still holds the key, and leaves other text alone', async () => {
		const { env, clip, later } = unit();

		expect(await clip.copy(env, KEY_A, OWNER_A)).toBe(true);
		later(CLIPBOARD_TTL_MS - 1);
		await env.fireTimers();
		expect(env.clip.text).toBe(KEY_A);
		later(1);
		await env.fireTimers();
		expect(env.clip.text).toBe('');
		expect(clip.owner()).toBeNull();

		// The user copied something else after the key: the deadline leaves it
		expect(await clip.copy(env, KEY_B, OWNER_B)).toBe(true);
		await env.clipboardWrite(USER_TEXT);
		later(CLIPBOARD_TTL_MS);
		await env.fireTimers();
		expect(env.clip.text).toBe(USER_TEXT);
		expect(env.clip.writes).toEqual([ KEY_A, '', KEY_B, USER_TEXT ]);
		expect(clip.keyUntil(() => true, 'any')).toBe(0);
	});

	test('E45: a newer copy started while an older one is written wins — the older leaves no record, no deadline and not its key', async () => {
		const { env, clip, later } = unit();
		const gate = gated(env);
		const older = clip.copy(env, KEY_A, OWNER_A);

		await env.flush();

		const newer = clip.copy(env, KEY_B, OWNER_B);

		await env.flush();
		expect(gate.waiting()).toEqual([ `write:${KEY_A}`, `write:${KEY_B}` ]);

		// The older write ends first: it is not the latest any more
		await gate.go(`write:${KEY_A}`);
		expect(await older).toBe(false);
		expect(clip.owner()).toBeNull();
		expect(env.clip.timers).toEqual([]);

		await gate.go(`write:${KEY_B}`);
		expect(await newer).toBe(true);
		expect(clip.owner()).toEqual(OWNER_B);
		expect(env.clip.timers).toHaveLength(1);

		// The older one's clear sees the newer key and leaves it
		await gate.go('read');
		await clip.idle();
		expect(gate.waiting()).toEqual([]);
		expect(env.clip.text).toBe(KEY_B);

		// Only the newer one's deadline clears
		later(CLIPBOARD_TTL_MS);
		await env.fireTimers();
		await gate.go('read');
		await gate.go('write:');
		expect(env.clip.text).toBe('');
	});

	test('E45: overlapping copies whose writes end in the other order — the older key never stays on the clipboard', async () => {
		const { env, clip } = unit();
		const gate = gated(env);
		const older = clip.copy(env, KEY_A, OWNER_A);

		await env.flush();

		const newer = clip.copy(env, KEY_B, OWNER_B);

		await env.flush();
		await gate.go(`write:${KEY_B}`);
		expect(await newer).toBe(true);
		await gate.go(`write:${KEY_A}`);
		expect(await older).toBe(false);
		expect(clip.owner()).toEqual(OWNER_B);
		expect(env.clip.timers).toHaveLength(1);

		await gate.go('read');
		await gate.go('write:');
		await clip.idle();
		expect(env.clip.text).not.toContain(KEY_A);
	});

	test('E45: a clear racing a new copy does not wipe the new key, whichever ends first; if the new write is refused, the old key goes after all', async () => {
		for (const order of [ 'read first', 'write first', 'write first, read answered before it', 'write refused' ]) {
			const { env, clip } = unit();

			expect(await clip.copy(env, KEY_A, OWNER_A)).toBe(true);

			const gate = gated(env, (order == 'write first, read answered before it') ? 'call' : 'release');
			const cleared = clip.clear(env);

			// The record goes at once
			expect(clip.owner()).toBeNull();

			const copied = clip.copy(env, KEY_B, OWNER_B);

			await env.flush();
			expect(gate.waiting()).toEqual([ 'read', `write:${KEY_B}` ]);

			if (order == 'read first') {
				await gate.go('read');
				await gate.go(`write:${KEY_B}`);
			} else
			if (order.startsWith('write first')) {
				await gate.go(`write:${KEY_B}`);
				await gate.go('read');
			} else {
				await gate.go('read');
				await gate.go(`write:${KEY_B}`, true);
				// The clear left KEY_A for the new copy to replace; that one failed, so KEY_A goes now
				await gate.go('read');
				await gate.go('write:');
			};

			await cleared;
			await clip.idle();
			expect(gate.waiting(), order).toEqual([]);

			if (order == 'write refused') {
				expect(await copied).toBe(false);
				expect(env.clip.text, order).toBe('');
				expect(clip.owner()).toBeNull();
			} else {
				expect(await copied).toBe(true);
				expect(env.clip.text, order).toBe(KEY_B);
				expect(clip.owner()).toEqual(OWNER_B);
				expect(env.clip.writes, order).toEqual([ KEY_A, KEY_B ]);
			};
		};
	});

	test('E45: the deadline firing while a new copy is written leaves the new key', async () => {
		const { env, clip, later } = unit();

		expect(await clip.copy(env, KEY_A, OWNER_A)).toBe(true);

		const gate = gated(env);
		const copied = clip.copy(env, KEY_B, OWNER_B);

		await env.flush();
		later(CLIPBOARD_TTL_MS);
		await env.fireTimers();
		await gate.go('read');
		await gate.go(`write:${KEY_B}`);
		expect(await copied).toBe(true);
		await clip.idle();
		expect(gate.waiting()).toEqual([]);
		expect(env.clip.text).toBe(KEY_B);
		expect(clip.owner()).toEqual(OWNER_B);
	});
	test('E45: a clear that names a copy still being written revokes it — no record, no deadline, its key goes; one it does not name stays', async () => {
		for (const named of [ true, false ]) {
			const { env, clip } = unit();
			const gate = gated(env);
			const copied = clip.copy(env, KEY_A, OWNER_A);

			await env.flush();
			clip.clear(env, o => named && (o.connectionId == OWNER_A.connectionId));
			await gate.go(`write:${KEY_A}`);
			expect(await copied).toBe(!named);

			if (named) {
				expect(clip.owner()).toBeNull();
				expect(env.clip.timers).toEqual([]);
				await gate.go('read');
				await gate.go('write:');
				await clip.idle();
				expect(env.clip.text).toBe('');
			} else {
				expect(clip.owner()).toEqual(OWNER_A);
				expect(env.clip.timers).toHaveLength(1);
				await clip.idle();
				expect(env.clip.text).toBe(KEY_A);
			};
			expect(gate.waiting()).toEqual([]);
		};
	});

	test('E45: a copy started while the clipboard is being emptied writes after the empty write', async () => {
		const { env, clip } = unit();

		expect(await clip.copy(env, KEY_A, OWNER_A)).toBe(true);

		const gate = gated(env);

		clip.clear(env);
		await env.flush();
		await gate.go('read');
		expect(gate.waiting()).toEqual([ 'write:' ]);

		const copied = clip.copy(env, KEY_B, OWNER_B);

		await env.flush();
		// The new key waits for the empty write, so the empty write can't land over it
		expect(gate.waiting()).toEqual([ 'write:' ]);
		await gate.go('write:');
		await gate.go(`write:${KEY_B}`);
		expect(await copied).toBe(true);
		expect(env.clip.text).toBe(KEY_B);
		expect(clip.owner()).toEqual(OWNER_B);
	});
});

describe('E45: quit and logout', () => {
	test('E45: shutdown starts the clear synchronously; settled() ends once the clipboard is empty', async () => {
		const { env, svc } = machine();

		expect(await svc.copySecret({ accountId: 'acc-a', connectionId: 'claude-desktop', text: KEY_A })).toEqual({ ok: true });

		// A read that takes a while, as a real one may
		env.clipboardRead = () => new Promise<string>(resolve => setTimeout(() => resolve(env.clip.text), 20));
		svc.shutdown();
		expect(env.clip.text).toBe(KEY_A);
		await svc.settled(1000);
		expect(env.clip.text).toBe('');
		expect(env.clip.writes).toEqual([ KEY_A, '' ]);
	});

	test('E45: shutdown settles a clipboard the user wrote after the key without erasing it', async () => {
		const { env, svc } = machine();

		expect(await svc.copySecret({ accountId: 'acc-a', connectionId: 'claude-desktop', text: KEY_A })).toEqual({ ok: true });
		await env.clipboardWrite(USER_TEXT);
		svc.shutdown();
		await svc.settled(1000);
		expect(env.clip.text).toBe(USER_TEXT);
	});

	test('E45: a quit or logout while a key is being written — the copy is not reported, and settled() ends with the key gone', async () => {
		for (const end of [ 'shutdown', 'accountStopped' ] as const) {
			const { env, svc } = machine();
			const gate = gated(env);
			const copied = svc.copySecret({ accountId: 'acc-a', connectionId: 'claude-desktop', text: KEY_A });

			await env.flush();
			expect(gate.waiting()).toEqual([ `write:${KEY_A}` ]);

			if (end == 'shutdown') {
				svc.shutdown();
			} else {
				svc.accountStopped();
			};

			let done = false;
			const settled = svc.settled(1000).then(() => {
				done = true;
			});

			await gate.go(`write:${KEY_A}`);
			expect(await copied, end).toEqual({ ok: false });
			await gate.go('read');
			expect(done).toBe(false);
			await gate.go('write:');
			await settled;
			expect(env.clip.text, end).toBe('');
		};
	});

	test('E45: settled() is bounded — a clipboard that never answers holds the quit up to the given time only', async () => {
		const { env, svc, later } = machine();

		expect(await svc.copySecret({ accountId: 'acc-a', connectionId: 'claude-desktop', text: KEY_A })).toEqual({ ok: true });
		gated(env);
		svc.shutdown();

		let done = false;
		const settled = svc.settled(1000).then(() => {
			done = true;
		});

		await env.flush();
		later(999);
		await env.fireTimers();
		expect(done).toBe(false);
		later(1);
		await env.fireTimers();
		await settled;
		expect(done).toBe(true);
	});

	test('E45: settled() with nothing pending ends at once and leaves no timer; before anything was set up it builds nothing', async () => {
		const { env, svc } = machine();

		await svc.settled(1000);
		expect(env.clip.timers).toEqual([]);

		const factory = vi.fn(() => {
			throw new Error('not built at quit');
		});

		await new AiConnectService(factory).settled(1000);
		expect(factory).not.toHaveBeenCalled();
	});
});
