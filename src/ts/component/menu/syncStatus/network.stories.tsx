import React from 'react';
import type { Meta, StoryObj } from '@storybook/react';
import { withMenuClass } from '../../../../../.storybook/decorators';
import * as I from 'Interface';
import MenuSyncStatusNetwork from './network';

const NOW = Math.floor(Date.now() / 1000);

const node = (peerId: string, nodeTypes: string[]): I.RecoveryPeer => ({
	peerId,
	kind: I.RecoveryPeerKind.Network,
	nodeTypes,
	openConnections: 1,
	transport: 'quic',
	protoVersion: 0,
	dialAttempts: 0,
	lastError: null,
	discoveredLocally: false,
	exchanged: false,
	hasAccountSpace: false,
	sharedSpaceCount: 0,
});

// Seeded during the first render: the panel reads the space's sync status and the start-up node peers from the stores
const seed = (status: I.SyncStatusSpace, error = I.SyncStatusError.None) => {
	S.Auth.syncStatusUpdate({ ...S.Auth.getDefaultSyncStatus(), id: S.Common.space, status, error });

	S.Recovery.peers.clear();
	[ node('12D3KooWTree1', [ 'tree' ]), node('12D3KooWTree2', [ 'tree' ]), node('12D3KooWFile1', [ 'file' ]) ].forEach(it => S.Recovery.peers.set(it.peerId, it));
};

const meta: Meta<typeof MenuSyncStatusNetwork> = {
	title: 'Menu/SyncStatus/Network',
	component: MenuSyncStatusNetwork,
	tags: [ 'autodocs' ],
	decorators: [ withMenuClass('menuSyncStatus') ],
	render: (args) => (
		<div className="syncTabPanel isOpen">
			<MenuSyncStatusNetwork {...args} />
		</div>
	),
};
export { meta as default };
type Story = StoryObj<typeof meta>;

export const Synced: Story = {
	args: {
		message: 'End-to-end encrypted',
		lastSyncedAt: NOW - 120,
	},
	beforeEach: () => seed(I.SyncStatusSpace.Synced),
};

export const StorageLimit: Story = {
	args: {
		message: 'Storage limit reached',
		buttons: [ { id: 'upgradeMembership', name: 'Add more storage' } ],
		lastSyncedAt: NOW - 3 * 3600,
	},
	beforeEach: () => seed(I.SyncStatusSpace.Error, I.SyncStatusError.StorageLimitExceed),
};

export const Offline: Story = {
	args: {
		message: 'No connection',
		lastSyncedAt: NOW - 86400,
	},
	beforeEach: () => seed(I.SyncStatusSpace.Offline),
};
