import * as I from 'Interface';

/**
 * Pure helpers for the device list in the Sync status menu: grouping, names, row status.
 * Texts are returned as translation key suffixes (`menuSyncStatusDevice<Key>`), so this module stays
 * free of i18n and can be unit-tested.
 */

export const ID_SUFFIX_LENGTH = 6;

export enum DeviceStatusKey {
	ThisDevice		 = 'ThisDevice',
	Online			 = 'Online',
	Syncing			 = 'Syncing',
	LastSynced		 = 'LastSynced',
	NeverSynced		 = 'NeverSynced',
	Unknown			 = 'Unknown',
};

export interface DeviceGroups {
	visible: I.DeviceStatus[];
	inactive: I.DeviceStatus[];
	hidden: I.DeviceStatus[];
};

export interface DeviceRowStatus {
	key: DeviceStatusKey;
	/** Unix seconds of the last sync, for LastSynced */
	time?: number;
	/** Online and Syncing are shown in the accent color */
	isAccent: boolean;
};

/**
 * Splits rows into the main group (active, not hidden), inactive and hidden.
 * A row that is hidden and inactive counts as hidden. This device is always in the main group.
 * Heart's order is kept inside each group.
 */
export const groupDevices = (statuses: I.DeviceStatus[]): DeviceGroups => {
	const ret: DeviceGroups = { visible: [], inactive: [], hidden: [] };

	for (const item of statuses) {
		if (item.isCurrent) {
			ret.visible.push(item);
		} else
		if (item.hidden) {
			ret.hidden.push(item);
		} else
		if (!item.active) {
			ret.inactive.push(item);
		} else {
			ret.visible.push(item);
		};
	};

	return ret;
};

/**
 * The count shown on the folded P2P pill: the other devices of the main group with a live LAN or relay
 * connection right now. This device is never counted.
 */
export const deviceOnlineCount = (statuses: I.DeviceStatus[]): number => {
	return groupDevices(statuses).visible.filter(it => !it.isCurrent && it.online).length;
};

/**
 * Whether the device list starts expanded: in P2P mode, a device of the main group may be missing
 * changes from this device.
 */
export const deviceListNeedsAttention = (list: I.DeviceList | null): boolean => {
	if (!list || (list.syncMode != I.DeviceSyncMode.P2P)) {
		return false;
	};

	return groupDevices(list.statuses).visible.some(it => deviceWarningSince(it, list.syncMode) > 0);
};

/**
 * The name from the device's own data: nickname, else model, else hostname. Empty when all three are.
 */
export const deviceBaseName = (item: I.DeviceStatus): string => {
	return String(item.nickname || item.model || item.hostname || '').trim();
};

export const deviceIdSuffix = (id: string): string => {
	return String(id || '').slice(-ID_SUFFIX_LENGTH);
};

/**
 * Base names used by more than one of the given rows. Those rows show an id suffix.
 */
export const deviceDuplicateNames = (statuses: I.DeviceStatus[]): Set<string> => {
	const seen = new Set<string>();
	const ret = new Set<string>();

	for (const item of statuses) {
		const name = deviceBaseName(item);

		if (!name) {
			continue;
		};

		if (seen.has(name)) {
			ret.add(name);
		};
		seen.add(name);
	};

	return ret;
};

export const deviceRowStatus = (item: I.DeviceStatus, syncMode: I.DeviceSyncMode): DeviceRowStatus => {
	if (item.isCurrent) {
		return { key: DeviceStatusKey.ThisDevice, isAccent: false };
	};

	if (syncMode == I.DeviceSyncMode.P2P) {
		if (item.syncing) {
			return { key: DeviceStatusKey.Syncing, isAccent: true };
		};
		if (item.online) {
			return { key: DeviceStatusKey.Online, isAccent: true };
		};
		if (item.lastSyncedAt > 0) {
			return { key: DeviceStatusKey.LastSynced, time: item.lastSyncedAt, isAccent: false };
		};
		return { key: DeviceStatusKey.NeverSynced, isAccent: false };
	};

	if (item.online) {
		return { key: DeviceStatusKey.Online, isAccent: true };
	};
	if (item.lastCloudSyncAt > 0) {
		return { key: DeviceStatusKey.LastSynced, time: item.lastCloudSyncAt, isAccent: false };
	};
	return { key: DeviceStatusKey.Unknown, isAccent: false };
};

/**
 * Unix seconds since which the device may be missing changes from this device. 0 for none.
 * Only P2P mode tracks it, and never for this device.
 */
export const deviceWarningSince = (item: I.DeviceStatus, syncMode: I.DeviceSyncMode): number => {
	if ((syncMode != I.DeviceSyncMode.P2P) || item.isCurrent) {
		return 0;
	};
	return Math.max(0, Number(item.pendingSince) || 0);
};

/**
 * Whether the device is online over the local network: its peer id is among the LAN peers that
 * `P2PStatusUpdate` reports for any space.
 */
export const deviceIsLan = (item: I.DeviceStatus, localPeerIds: Set<string>): boolean => {
	return !item.isCurrent && item.online && localPeerIds.has(item.id);
};

export const deviceKindIcon = (kind: I.DeviceKind): string => {
	switch (kind) {
		case I.DeviceKind.Phone:	 return 'type/phone-portrait';
		case I.DeviceKind.Tablet:	 return 'type/tablet-portrait';
		case I.DeviceKind.Desktop:	 return 'type/desktop';
		case I.DeviceKind.Server:	 return 'type/server';
		default:					 return 'type/laptop';
	};
};
