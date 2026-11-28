/**
 * The one guarded copy (tokens-plan §3.4): the only way a key, or a snippet with a key, reaches the clipboard.
 * Main writes the text and keeps only `{ sha256 of the text, generation, deadline }` in memory (never the text);
 * a new copy replaces it. Clearing (the record turned "Connected", the deadline, Cancel setup or Disconnect,
 * an account switch, quit) empties the clipboard only while it still holds exactly that text and that copy is
 * the latest. Best effort: a crash of Anytype leaves it.
 *
 * Electron 45 reads and writes the clipboard asynchronously. Its synchronous `clear()` would erase whatever the
 * user copied after the key, so it is never used:
 * - a copy takes its generation before it writes: the copy started last is the latest, whichever write ends first.
 *   Only the latest one, once written, becomes the record and arms the deadline; an earlier one that ends after a
 *   later one started, or one a clear named while it was written, leaves no record and its text goes again;
 * - a clear drops the record at once (`keyUntil`, `owner`), then reads the clipboard and writes it empty, unless a
 *   copy is being written (it replaces the text; should it fail, the text goes then) or one was written meanwhile;
 * - `idle()` waits for every copy and clear started so far (quit: Api.exit waits for it, briefly).
 */
import crypto from 'crypto';
import type { Env } from './types';
import { keyFingerprint } from './digest';

/** How long a copied key stays on the clipboard */
export const CLIPBOARD_TTL_MS = 5 * 60 * 1000;

/** Whose key it is: a record, or a key not recorded yet */
export interface SecretOwner {
	accountId: string;
	connectionId?: string;
	appHash?: string;
};

/** A copy whose write hasn't ended yet; `revoked`: a clear named it meanwhile */
interface Flight {
	owner: SecretOwner;
	revoked: boolean;
};

const digest = (text: string): string => crypto.createHash('sha256').update(text, 'utf8').digest('hex');

export class SecretClipboard {

	/** `fp`: the text's key fingerprint (equal to a record's `keyFp` only when the text is exactly that key); `until`: the deadline */
	private held: { hash: string; fp: string; until: number; generation: number; owner: SecretOwner; cancel: () => void } | null = null;
	/** Taken by every copy before it writes: the latest copy has the highest */
	private generation = 0;
	/** Copies written so far: a clear that sees it change while it read the clipboard leaves the clipboard alone */
	private landings = 0;
	/** Copies being written, by generation */
	private writing = new Map<number, Flight>();
	/** Texts (sha256) a clear left because a copy was being written: that copy replaces them, or they go once it fails */
	private deferred = new Set<string>();
	/** The last empty write: a copy writes after it, so an empty write never lands over a newer key */
	private emptying: Promise<void> = Promise.resolve();
	/** Copies and clears that haven't ended */
	private pending = new Set<Promise<void>>();

	/**
	 * Writes `text`. False when the clipboard can't be written, when a later copy started before this one was written
	 * (that one wins), or when a clear named this one meanwhile (its text leaves the clipboard again)
	 */
	copy (env: Env, text: string, owner: SecretOwner): Promise<boolean> {
		// Taken before the write: a copy that starts while this one is written is the latest
		const generation = ++this.generation;
		const flight: Flight = { owner: { ...owner }, revoked: false };

		this.writing.set(generation, flight);
		return this.track(this.write(env, text, generation, flight));
	};

	/** The latest copy's owner, or null */
	owner (): SecretOwner | null {
		return this.held ? { ...this.held.owner } : null;
	};

	/**
	 * The latest copy, not cleared yet, is exactly the key with fingerprint `fp` (not a snippet, not another key) and
	 * the one `match` names: its deadline, else 0. The clipboard itself is not read (R7)
	 */
	keyUntil (match: (owner: SecretOwner) => boolean, fp: string): number {
		return (this.held && !!fp && (this.held.fp == fp) && match({ ...this.held.owner })) ? this.held.until : 0;
	};

	/**
	 * Clears the latest copy when `match` (default: any) says it is the one; a copy still being written that `match`
	 * names doesn't stay either. The record goes at once; the promise ends once the clipboard was read and emptied
	 */
	clear (env: Env, match?: (owner: SecretOwner) => boolean): Promise<void> {
		const names = (owner: SecretOwner): boolean => !match || match({ ...owner });

		for (const flight of this.writing.values()) {
			if (names(flight.owner)) {
				flight.revoked = true;
			};
		};

		return (this.held && names(this.held.owner)) ? this.clearGeneration(env, this.held.generation) : Promise.resolve();
	};

	/** Ends once every copy and clear started so far, and every clear they start, has ended; never rejects */
	async idle (): Promise<void> {
		while (this.pending.size) {
			await Promise.all([ ...this.pending ]);
		};
	};

	private async write (env: Env, text: string, generation: number, flight: Flight): Promise<boolean> {
		let written = false;

		try {
			await this.emptying;
			await env.clipboardWrite(text);
			written = true;
		} catch (e) { /* not written */ };

		this.writing.delete(generation);

		if (!written) {
			// The texts a clear left for this copy to replace are still on the clipboard
			this.retryDeferred(env);
			return false;
		};

		this.landings++;
		this.deferred.clear();

		const hash = digest(text);

		// Named by a clear while it was written (logout, quit), or a later copy started meanwhile (that one wins):
		// no record, no deadline, and the text goes again (unless the later copy replaces it first)
		if (flight.revoked || (generation != this.generation)) {
			this.wipe(env, hash);
			return false;
		};

		this.held?.cancel();
		this.held = {
			hash, fp: keyFingerprint(text), until: env.now() + CLIPBOARD_TTL_MS, generation, owner: flight.owner,
			cancel: env.setTimer(() => this.clearGeneration(env, generation), CLIPBOARD_TTL_MS),
		};
		return true;
	};

	private clearGeneration (env: Env, generation: number): Promise<void> {
		const held = this.held;

		if (!held || (held.generation != generation)) {
			return Promise.resolve();
		};

		this.held = null;
		held.cancel();
		return this.wipe(env, held.hash);
	};

	/** Empties the clipboard while it holds exactly the text with `hash` and no copy is being written, or was meanwhile */
	private wipe (env: Env, hash: string): Promise<void> {
		const landings = this.landings;

		return this.track((async () => {
			try {
				const text = await env.clipboardRead();

				// A copy is being written: it replaces the text (and should it fail, the text goes then)
				if (this.writing.size) {
					this.deferred.add(hash);
					return;
				};
				// A copy was written while the clipboard was read: the clipboard holds that one now
				if ((this.landings != landings) || (digest(text) != hash)) {
					return;
				};

				const empty = Promise.resolve(env.clipboardWrite(''));

				this.emptying = empty.catch(() => {});
				await empty;
			} catch (e) { /* best effort */ };
		})());
	};

	/** A copy wasn't written: once no other copy is being written, the texts left for it to replace go after all */
	private retryDeferred (env: Env): void {
		if (this.writing.size) {
			return;
		};

		const hashes = [ ...this.deferred ];

		this.deferred.clear();
		hashes.forEach(hash => this.wipe(env, hash));
	};

	/** Keeps `p` among the pending operations until it ends */
	private track<T> (p: Promise<T>): Promise<T> {
		const done = p.then(() => {}, () => {});

		this.pending.add(done);
		done.then(() => this.pending.delete(done));
		return p;
	};

};
