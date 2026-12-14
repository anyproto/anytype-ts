import { describe, expect, it } from 'vitest';
import * as I from 'Interface';
import {
	groupDevices, deviceOnlineCount, deviceListNeedsAttention, deviceBaseName, deviceIdSuffix, deviceDuplicateNames,
	deviceRowStatus, deviceWarningSince, deviceIsLan, deviceKindIcon, DeviceStatusKey,
} from './device';

const device = (p: Partial<I.DeviceStatus>): I.DeviceStatus => ({
	id: 'peer-000000',
	nickname: '',
	model: '',
	chip: '',
	kind: I.DeviceKind.Unknown,
	hostname: '',
	platform: '',
	osVersion: '',
	appVersion: '',
	isCurrent: false,
	online: false,
	active: true,
	hidden: false,
	lastCloudSyncAt: 0,
	lastSyncedAt: 0,
	syncing: false,
	pendingSince: 0,
	...p,
});

describe('groupDevices', () => {
	it('keeps this device in the main group, and hidden wins over inactive', () => {
		const current = device({ id: 'a', isCurrent: true, active: false });
		const active = device({ id: 'b' });
		const inactive = device({ id: 'c', active: false });
		const hidden = device({ id: 'd', hidden: true });
		const hiddenInactive = device({ id: 'e', hidden: true, active: false });
		const groups = groupDevices([ current, active, inactive, hidden, hiddenInactive ]);

		expect(groups.visible.map(it => it.id)).toEqual([ 'a', 'b' ]);
		expect(groups.inactive.map(it => it.id)).toEqual([ 'c' ]);
		expect(groups.hidden.map(it => it.id)).toEqual([ 'd', 'e' ]);
	});

	it('counts the other online devices of the main group, never this device', () => {
		const list = [
			device({ isCurrent: true, online: true }),
			device({ online: true }),
			device({}),
			device({ active: false, online: true }),
			device({ hidden: true, online: true }),
		];

		expect(deviceOnlineCount(list)).toBe(1);
		expect(deviceOnlineCount([ device({ isCurrent: true, online: true }) ])).toBe(0);
		expect(deviceOnlineCount([])).toBe(0);
	});
});

describe('deviceListNeedsAttention', () => {
	const pending = device({ id: 'b', pendingSince: 1800000000 });

	it('is true only in P2P mode with a warning in the main group', () => {
		expect(deviceListNeedsAttention({ syncMode: I.DeviceSyncMode.P2P, statuses: [ pending ] })).toBe(true);
		expect(deviceListNeedsAttention({ syncMode: I.DeviceSyncMode.Hosted, statuses: [ pending ] })).toBe(false);
		expect(deviceListNeedsAttention({ syncMode: I.DeviceSyncMode.P2P, statuses: [ device({}) ] })).toBe(false);
		expect(deviceListNeedsAttention(null)).toBe(false);
	});

	it('ignores hidden and inactive rows', () => {
		const statuses = [ device({ hidden: true, pendingSince: 1 }), device({ active: false, pendingSince: 1 }) ];
		expect(deviceListNeedsAttention({ syncMode: I.DeviceSyncMode.P2P, statuses })).toBe(false);
	});
});

describe('names', () => {
	it('prefers nickname, then model, then hostname', () => {
		expect(deviceBaseName(device({ nickname: 'Work', model: 'MacBook Air', hostname: 'mac.local' }))).toBe('Work');
		expect(deviceBaseName(device({ model: 'MacBook Air', hostname: 'mac.local' }))).toBe('MacBook Air');
		expect(deviceBaseName(device({ hostname: 'mac.local' }))).toBe('mac.local');
		expect(deviceBaseName(device({}))).toBe('');
	});

	it('takes the last 6 characters of the id', () => {
		expect(deviceIdSuffix('12D3KooWabcdef123456')).toBe('123456');
		expect(deviceIdSuffix('abc')).toBe('abc');
	});

	it('finds names used by more than one row', () => {
		const dups = deviceDuplicateNames([ device({ model: 'iPhone' }), device({ nickname: 'iPhone' }), device({ model: 'Pixel' }), device({}), device({}) ]);
		expect([ ...dups ]).toEqual([ 'iPhone' ]);
	});
});

describe('deviceRowStatus', () => {
	const { P2P, Hosted } = I.DeviceSyncMode;

	it('shows This device for the current device in any mode', () => {
		expect(deviceRowStatus(device({ isCurrent: true, online: true, syncing: true }), P2P).key).toBe(DeviceStatusKey.ThisDevice);
		expect(deviceRowStatus(device({ isCurrent: true }), Hosted).key).toBe(DeviceStatusKey.ThisDevice);
	});

	it('P2P: syncing, online, last synced directly, never synced', () => {
		expect(deviceRowStatus(device({ online: true, syncing: true, lastSyncedAt: 5 }), P2P)).toEqual({ key: DeviceStatusKey.Syncing, isAccent: true });
		expect(deviceRowStatus(device({ online: true, lastSyncedAt: 5 }), P2P)).toEqual({ key: DeviceStatusKey.Online, isAccent: true });
		expect(deviceRowStatus(device({ lastSyncedAt: 5, lastCloudSyncAt: 9 }), P2P)).toEqual({ key: DeviceStatusKey.LastSynced, time: 5, isAccent: false });
		expect(deviceRowStatus(device({ lastCloudSyncAt: 9 }), P2P).key).toBe(DeviceStatusKey.NeverSynced);
	});

	it('Hosted: online, last cloud sync, unknown; never syncing', () => {
		expect(deviceRowStatus(device({ online: true, syncing: true }), Hosted)).toEqual({ key: DeviceStatusKey.Online, isAccent: true });
		expect(deviceRowStatus(device({ lastSyncedAt: 5, lastCloudSyncAt: 9 }), Hosted)).toEqual({ key: DeviceStatusKey.LastSynced, time: 9, isAccent: false });
		expect(deviceRowStatus(device({ lastSyncedAt: 5 }), Hosted).key).toBe(DeviceStatusKey.Unknown);
	});
});

describe('deviceWarningSince', () => {
	it('is only set in P2P mode and never for this device', () => {
		expect(deviceWarningSince(device({ pendingSince: 7 }), I.DeviceSyncMode.P2P)).toBe(7);
		expect(deviceWarningSince(device({ pendingSince: 7 }), I.DeviceSyncMode.Hosted)).toBe(0);
		expect(deviceWarningSince(device({ pendingSince: 7, isCurrent: true }), I.DeviceSyncMode.P2P)).toBe(0);
	});
});

describe('deviceIsLan', () => {
	const lan = new Set([ 'a' ]);

	it('needs the device online and in the LAN peer list', () => {
		expect(deviceIsLan(device({ id: 'a', online: true }), lan)).toBe(true);
		expect(deviceIsLan(device({ id: 'a', online: false }), lan)).toBe(false);
		expect(deviceIsLan(device({ id: 'b', online: true }), lan)).toBe(false);
		expect(deviceIsLan(device({ id: 'a', online: true, isCurrent: true }), lan)).toBe(false);
	});
});

describe('deviceKindIcon', () => {
	it('maps kinds to the existing type icons, laptop for unknown', () => {
		expect(deviceKindIcon(I.DeviceKind.Phone)).toBe('type/phone-portrait');
		expect(deviceKindIcon(I.DeviceKind.Tablet)).toBe('type/tablet-portrait');
		expect(deviceKindIcon(I.DeviceKind.Desktop)).toBe('type/desktop');
		expect(deviceKindIcon(I.DeviceKind.Server)).toBe('type/server');
		expect(deviceKindIcon(I.DeviceKind.Laptop)).toBe('type/laptop');
		expect(deviceKindIcon(I.DeviceKind.Unknown)).toBe('type/laptop');
	});
});
