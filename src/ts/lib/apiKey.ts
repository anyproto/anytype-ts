import type * as I from 'Interface';
import { DateFormat } from '../interface/block/dataview';
import { LocalApiPermission } from '../interface/linkApproval';
import { isValidLinkGrant } from './linkApprovalGrant';
import Storage from './storage';

/** The "New" badge on Settings ▸ AI apps: the only thing the feature keeps in Storage */
const AI_APPS_SEEN_KEY = 'settingsAiApps';

export const aiAppsIsNew = (): boolean => !Storage.getOnboarding(AI_APPS_SEEN_KEY);

export const aiAppsMarkSeen = (): void => {
	Storage.setOnboarding(AI_APPS_SEEN_KEY);
};

export const API_KEY_NAME_MAX_BYTES = 128;

/** Grant presence, not the key's string format, determines legacy status and API-v1 compatibility. */
export const apiKeySupportsV1 = (grant?: I.LinkAppGrant): boolean => !grant || (
	isValidLinkGrant(grant) && grant.allSpaces && (grant.perm == LocalApiPermission.ReadWrite)
);

export const apiKeyCreateError = (name: string, grant: I.LinkAppGrant, expireAt = 0, now = Math.floor(Date.now() / 1000)): string => {
	if (!String(name || '').trim()) return 'apiKeyNameRequired';
	if (new TextEncoder().encode(name).length > API_KEY_NAME_MAX_BYTES) return 'apiKeyNameTooLong';
	if (!isValidLinkGrant(grant)) return 'apiKeyGrantRequired';
	if (!Number.isSafeInteger(expireAt) || ((expireAt != 0) && (expireAt <= now))) return 'apiKeyExpiryInvalid';
	return '';
};

export const sameLinkGrant = (a?: I.LinkAppGrant, b?: I.LinkAppGrant): boolean => !!a && !!b && (
	(a.allSpaces == b.allSpaces) && (a.perm == b.perm) &&
	(a.spaceIds.length == b.spaceIds.length) && a.spaceIds.every(id => b.spaceIds.includes(id))
);

export const API_KEY_TOOLTIP_MAX_SPACES = 10;

/** Space names for the grant tooltip, capped so a grant over many spaces cannot build an unbounded string. */
export const apiKeySpaceTooltip = (names: string[], max = API_KEY_TOOLTIP_MAX_SPACES): string => {
	const list = names.slice(0, max).join(', ');
	return names.length > max ? `${list}, …` : list;
};

/**
 * A key's last use (heart's `lastUsedAt`, unix seconds): `text` is "Last used today / yesterday / Dec 9, 2026",
 * `short` "Today / Yesterday / Dec 9, 2026" (a table cell), `full` the account's date format and the time. 0 is "no recorded use", not "never used": heart only tracks use
 * since GO-7636, so an older key may have been used before it; such a key gets no text rather than a claim that may be false.
 */
export const apiKeyLastUsed = (t: number): { text: string; short: string; full: string } => {
	if (!t) {
		return { text: '', short: '', full: '' };
	};

	const day = (v: number) => U.Date.date('d.m.Y', v);
	const date = U.Date.dateWithFormat(DateFormat.MonthAbbrBeforeDay, t);
	const full = `${U.Date.dateWithFormat(S.Common.dateFormat, t)}, ${U.Date.timeWithFormat(S.Common.timeFormat, t)}`;

	if (U.Date.isToday(t)) {
		return { text: translate('apiKeyLastUsedToday'), short: translate('commonToday'), full };
	};
	if (day(t) == day(U.Date.now() - J.Constant.day)) {
		return { text: translate('apiKeyLastUsedYesterday'), short: translate('commonYesterday'), full };
	};
	return { text: U.String.sprintf(translate('apiKeyLastUsed'), date), short: date, full };
};
