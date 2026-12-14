import type { Meta, StoryObj } from '@storybook/react';
import { withMenuClass } from '../../../../../.storybook/decorators';
import * as I from 'Interface';
import MenuSyncStatusDevices from './devices';

const NOW = Math.floor(Date.now() / 1000);

const device = (p: Partial<I.DeviceStatus>): I.DeviceStatus => ({
	id: '12D3KooWExample000000',
	nickname: '',
	model: '',
	chip: '',
	kind: I.DeviceKind.Laptop,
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

const statuses: I.DeviceStatus[] = [
	device({ id: '12D3KooWCurrent0a1b2c', model: 'MacBook Air (M2, 2022)', isCurrent: true }),
	device({ id: '12D3KooWPhone0d4e5f6', model: 'iPhone 17 Pro', kind: I.DeviceKind.Phone, online: true, syncing: true, lastSyncedAt: NOW - 600, lastCloudSyncAt: NOW - 300 }),
	device({ id: '12D3KooWPixel0778899', model: 'Pixel 9', kind: I.DeviceKind.Phone, lastSyncedAt: NOW - 3 * 86400, lastCloudSyncAt: NOW - 7200, pendingSince: NOW - 1800 }),
	device({ id: '12D3KooWStudio112233', nickname: 'Studio', kind: I.DeviceKind.Desktop, lastCloudSyncAt: NOW - 7200 }),
	device({ id: '12D3KooWOffice445566', hostname: 'office-pc', kind: I.DeviceKind.Desktop }),
	device({ id: '12D3KooWTabletaabbcc', model: 'iPad Air', kind: I.DeviceKind.Tablet, hidden: true }),
	device({ id: '12D3KooWOldMacddeeff', model: 'MacBook Air (M2, 2022)', active: false }),
];

const meta: Meta<typeof MenuSyncStatusDevices> = {
	title: 'Menu/SyncStatus/Devices',
	component: MenuSyncStatusDevices,
	tags: [ 'autodocs' ],
	decorators: [ withMenuClass('menuSyncStatus') ],
	args: {
		localPeerIds: new Set([ '12D3KooWPhone0d4e5f6' ]),
		isOpen: true,
		isRestricted: false,
	},
};
export { meta as default };
type Story = StoryObj<typeof meta>;

export const P2P: Story = {
	args: {
		list: { syncMode: I.DeviceSyncMode.P2P, statuses },
	},
};

export const Hosted: Story = {
	args: {
		list: { syncMode: I.DeviceSyncMode.Hosted, statuses },
	},
};

export const RestrictedFolded: Story = {
	args: {
		list: { syncMode: I.DeviceSyncMode.P2P, statuses },
		isOpen: false,
		isRestricted: true,
	},
};
