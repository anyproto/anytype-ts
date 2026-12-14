import React, { forwardRef, useEffect } from 'react';
import { Icon, Label, MenuItemVertical } from 'Component';
import * as I from 'Interface';

interface Button {
	id: string;
	name: string;
};

interface Props {
	message: string;
	buttons?: Button[];
	lastSyncedAt?: number;
	onResize?: () => void;
};

interface Line {
	id: string;
	label: string;
	value: string;
	className?: string;
};

const TRANSPORT_NAMES = { quic: 'QUIC', yamux: 'TCP' };

const MenuSyncStatusNetwork = forwardRef<HTMLDivElement, Props>((props, ref) => {

	const { message, lastSyncedAt, onResize } = props;
	const buttons = props.buttons || [];
	const { status, network } = S.Auth.getSyncStatus(S.Common.space);
	const isLocalOnly = network == I.SyncStatusNetwork.LocalOnly;
	const isOffline = status == I.SyncStatusSpace.Offline;
	const isSynced = !isLocalOnly && (status == I.SyncStatusSpace.Synced);
	const lines: Line[] = [];

	// Status: the live state of the space's sync.
	let statusText = isSynced ? translate('commonSynced') : message;
	if (!statusText && isOffline) {
		statusText = translate('menuSyncStatusInfoNetworkMessageOffline');
	};

	if (statusText) {
		let className = '';
		if (isSynced) {
			className = 'isAccent';
		} else
		if (status == I.SyncStatusSpace.Error) {
			className = 'isError';
		};

		lines.push({ id: 'status', label: translate('menuSyncStatusNetworkStatus'), value: statusText, className });
	};

	// Connection: the nodes this device connected to at start-up, shown while the status says it is online.
	// Heart reports them only during start-up, so they are not refreshed afterwards.
	if (!isLocalOnly && !isOffline) {
		const nodes = Array.from(S.Recovery.peers.values()).filter(it => (it.kind == I.RecoveryPeerKind.Network) && (it.openConnections > 0));

		if (nodes.length) {
			const transports = U.Common.arrayUnique(nodes.map(it => String(it.transport || '').toLowerCase()).filter(it => it));
			const parts = transports.map(it => TRANSPORT_NAMES[it] || it.toUpperCase());

			parts.push(U.String.sprintf(translate('menuSyncStatusNetworkNodes'), nodes.length, U.Common.plural(nodes.length, translate('pluralNode'))));
			lines.push({ id: 'connection', label: translate('menuSyncStatusNetworkConnection'), value: parts.join(' · ') });
		};
	};

	// Last synced: the last time a round with a node found this device's spaces equal.
	if (!isLocalOnly && lastSyncedAt) {
		const diff = Math.max(0, U.Date.now() - lastSyncedAt);
		const value = (diff < 60) ? translate('menuSyncStatusNetworkJustNow') : U.String.sprintf(translate('menuSyncStatusNetworkAgo'), U.Date.duration(diff));

		lines.push({ id: 'lastSynced', label: translate('menuSyncStatusNetworkLastSynced'), value });
	};

	const linesKey = lines.map(it => `${it.id}:${it.value}`).join('|');

	useEffect(() => {
		onResize?.();
	}, [ linesKey, buttons.length ]);

	const onClick = (item: Button) => {
		S.Menu.closeAll();

		switch (item.id) {
			case 'updateApp': {
				Renderer.send('updateCheck');
				break;
			};

			case 'upgradeMembership': {
				Action.membershipUpgrade();
				break;
			};
		};
	};

	return (
		<div ref={ref} className="syncNetwork">
			{lines.map(line => {
				const cn = [ 'value' ];

				if (line.className) {
					cn.push(line.className);
				};

				return (
					<div key={line.id} className={`networkRow ${line.id}`}>
						<Label className="label" text={line.label} />
						<div className={cn.join(' ')}>{line.value}</div>
					</div>
				);
			})}

			{isSynced ? (
				<div className="note">
					<Icon name="sync/lock" className="lock" size={12} />
					<Label text={translate('menuSyncStatusInfoNetworkMessageSynced')} />
				</div>
			) : ''}

			{buttons.map(item => (
				<MenuItemVertical
					key={item.id}
					id={item.id}
					name={item.name}
					onClick={() => onClick(item)}
				/>
			))}
		</div>
	);

});

export default MenuSyncStatusNetwork;
