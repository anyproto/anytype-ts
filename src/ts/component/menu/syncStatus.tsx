import React, { forwardRef, useRef, useEffect, useState, useImperativeHandle } from 'react';
import { AutoSizer, CellMeasurer, InfiniteLoader, List, CellMeasurerCache } from 'react-virtualized';
import { Title, Icon, IconObject, ObjectName, EmptySearch, UpsellBanner, Label } from 'Component';
import * as I from 'Interface';
import Storage from 'Lib/storage';
import { deviceOnlineCount, deviceListNeedsAttention } from 'Lib/util/device';
import MenuSyncStatusDevices from './syncStatus/devices';
import MenuSyncStatusNetwork from './syncStatus/network';

const HEIGHT = 28;
const WARNING_HEIGHT = 52; // .dataLocationWarning: 44px padding box + 8px top margin
const BANNER_SPACING = 18; // .upsellBanner: 14px top margin + 4px content gap, on top of its measured height
const LIMIT = 12;
const SUB_ID = 'syncStatusObjectsList';
const TAB_KEY = 'syncStatusTab';
const HEADER_HEIGHT = 28; // .syncPanel on one line
const PANEL_HEIGHT = 52; // .content: 16px top padding + 28px .syncPanel + 8px bottom
const SECTION_GAP = 4; // .content row gap
const TAB_P2P = 'p2p';
const TAB_NETWORK = 'network';

const MenuSyncStatus = forwardRef<I.MenuRef, I.Menu>((props, ref) => {

	const { param, setActive, getId, getContainer, onKeyDown, position, close } = props;
	const { classNameWrap } = param;
	const [ isLoading, setIsLoading ] = useState(false);
	const [ itemId, setItemId ] = useState('');
	const listRef = useRef(null);
	const n = useRef(0);
	const cache = useRef(new CellMeasurerCache({ fixedWidth: true, defaultHeight: HEIGHT }));
	const keydownHandler = useRef(null);
	const clickHandler = useRef(null);
	const emptyText = U.Data.isLocalNetwork() ? translate('menuSyncStatusEmptyLocal') : translate('menuSyncStatusEmpty');
	const canModerate = U.Space.canMyParticipantModerate();
	const deviceList = H.useDeviceList();
	const [ tab, setTab ] = useState('');
	const isTabDecided = useRef(false);
	const panelRef = useRef<HTMLDivElement>(null);
	const isPanelShownRef = useRef(false);
	const hasDevices = !!deviceList && (deviceList.syncMode != I.DeviceSyncMode.Unknown) && (deviceList.statuses.length > 0);
	const isDevicesOpen = hasDevices && (tab == TAB_P2P);

	// The pills are tabs of one panel, one open at a time. The starting tab is decided once per showing,
	// from the first device list response: the one that needs attention, or else the stored choice.
	// The stored choice is not changed.
	useEffect(() => {
		if (!deviceList || isTabDecided.current) {
			return;
		};

		const { status } = S.Auth.getSyncStatus(S.Common.space);
		const hasP2P = (deviceList.syncMode != I.DeviceSyncMode.Unknown) && (deviceList.statuses.length > 0);
		const stored = String(Storage.get(TAB_KEY)?.tab || '');

		let start = '';
		if ([ I.SyncStatusSpace.Error, I.SyncStatusSpace.Upgrade ].includes(status)) {
			start = TAB_NETWORK;
		} else
		if (hasP2P && deviceListNeedsAttention(deviceList)) {
			start = TAB_P2P;
		} else
		if ((stored == TAB_NETWORK) || ((stored == TAB_P2P) && hasP2P)) {
			start = stored;
		};

		isTabDecided.current = true;
		setTab(start);
	}, [ deviceList ]);

	// A tab closing unmounts its panel, so the menu is sized again here too.
	useEffect(() => {
		position();
	}, [ tab ]);

	useEffect(() => {
		load();
		rebind();

		return () => {
			unbind();
			U.Subscription.destroyList([ SUB_ID ]);
		};
	}, []);

	const rebind = () => {
		unbind();
		keydownHandler.current = (e: any) => onKeyDown(e);
		U.Dom.addEvent(window, 'keydown', keydownHandler.current);

		clickHandler.current = () => onCloseInfo();
		const obj = getContainer();
		if (obj) {
			U.Dom.addEvent(obj, 'click', clickHandler.current);
		};
	};

	const unbind = () => {
		if (keydownHandler.current) {
			U.Dom.removeEvent(window, 'keydown', keydownHandler.current);
			keydownHandler.current = null;
		};

		if (clickHandler.current) {
			const obj = getContainer();
			if (obj) {
				U.Dom.removeEvent(obj, 'click', clickHandler.current);
			};
			clickHandler.current = null;
		};
	};

	const onContextMenu = (e, item) => {
		e.stopPropagation();

		const canWrite = U.Space.canMyParticipantWrite();
		const canDelete = S.Block.isAllowed(item.restrictions, [ I.RestrictionObject.Delete ]);
		const element = `#${getId()} #item-${U.Common.esc(item.id)}`;
		const itemElement = U.Dom.select(`#item-${U.Common.esc(item.id)}`, getContainer());
		const options: any[] = [
			{ id: 'open', name: translate('commonOpen') }
		];

		if (canWrite && canDelete) {
			options.push({ id: 'delete', color: 'destructive', name: translate('commonDeleteImmediately') });
		};

		S.Menu.open('select', {
			classNameWrap,
			element,
			horizontal: I.MenuDirection.Center,
			offsetY: 4,
			onOpen: () => U.Dom.addClass(itemElement, 'hover'),
			onClose: () => U.Dom.removeClass(itemElement, 'hover'),
			data: {
				options,
				onSelect: (e, option) => {
					switch (option.id) {
						case 'open': {
							U.Object.openAuto(item);
							break;
						};

						case 'delete': {
							Action.delete([ item.id ], analytics.route.syncStatus);
							break;
						};
					};
				},
			},
		});
	};

	const onTabToggle = (id: string) => {
		const next = (tab == id) ? '' : id;

		setTab(next);
		Storage.set(TAB_KEY, { tab: next });
	};

	const onPanelIconClick = (e, item) => {
		if (item.tab) {
			e.preventDefault();
			e.stopPropagation();

			onCloseInfo();
			onTabToggle(item.tab);
			return;
		};

		const menuParam = {
			classNameWrap,
			element: `#${getId()} #icon-${item.id}`,
			offsetY: 4,
			passThrough: true,
			horizontal: I.MenuDirection.Center,
			data: item,
		};

		e.preventDefault();
		e.stopPropagation();

		if (S.Menu.isOpen('syncStatusInfo')) {
			if (item.id == itemId) {
				onCloseInfo();
			} else {
				setItemId(item.id);
				S.Menu.update('syncStatusInfo', menuParam);
			};
		} else {
			setItemId(item.id);
			S.Menu.open('syncStatusInfo', menuParam);
		};
	};

	const onCloseInfo = () => {
		setItemId('');

		if (S.Menu.isOpen('syncStatusInfo')) {
			S.Menu.close('syncStatusInfo');
		};
	};

	const load = () => {
		if (U.Data.isLocalNetwork()) {
			return;
		};

		const filters: any[] = [
			{ relationKey: 'resolvedLayout', condition: I.FilterCondition.NotIn, value: U.Object.getSystemLayouts().concat(I.ObjectLayout.Participant) },
		];

		if (!canModerate) {
			const participant = U.Space.getMyParticipant();
			
			filters.push({ relationKey: 'creator', condition: I.FilterCondition.Equal, value: participant?.id });
		};

		const sorts = [
			{ relationKey: 'syncStatus', type: I.SortType.Custom, customOrder: [ I.SyncStatusObject.Error, I.SyncStatusObject.Syncing, I.SyncStatusObject.Queued, I.SyncStatusObject.Synced ] },
			{ relationKey: 'syncDate', type: I.SortType.Desc, includeTime: true },
		];

		setIsLoading(true);

		U.Subscription.subscribe({
			subId: SUB_ID,
			filters,
			sorts,
			keys: U.Subscription.syncStatusRelationKeys(),
			offset: 0,
			limit: 50,
		}, () => {
			setIsLoading(false);
			position();
			window.setTimeout(() => Onboarding.start('syncStatus', false), J.Constant.delay.menu);
		});
	};

	const getItems = () => {
		const records = S.Record.getRecords(SUB_ID).map(it => {
			if ([ I.SyncStatusObject.Syncing, I.SyncStatusObject.Queued ].includes(it.syncStatus)) {
				it.syncDate = U.Date.now();
			};
			return it;
		});

		return U.Data.groupDateSections(records, 'syncDate');
	};

	const getIcons = () => {
		const syncStatus = S.Auth.getSyncStatus(S.Common.space);
		const iconNetwork = getIconNetwork(syncStatus);
		const iconP2P = getIconP2P(syncStatus);

		return [ iconP2P, iconNetwork ];
	};

	const getIconP2P = (syncStatus) => {
		const { p2p, devicesCounter } = syncStatus;

		let iconColor = 'darkGrey';
		let message = '';
		let count = Number(devicesCounter) || 0;

		if (devicesCounter) {
			message = U.String.sprintf(translate('menuSyncStatusP2PDevicesConnected'), devicesCounter, U.Common.plural(devicesCounter, translate('pluralDevice')));
		} else {
			message = translate('menuSyncStatusP2PNoDevicesConnected');
		};

		// With the device list, the pill folds it: the count is the other devices online now, shown while folded.
		if (hasDevices) {
			count = isDevicesOpen ? 0 : deviceOnlineCount(deviceList.statuses);
		};

		const label = (count > 0) ? `${translate('menuSyncStatusLabelP2P')} · ${count}` : translate('menuSyncStatusLabelP2P');

		switch (p2p) {
			case I.P2PStatus.Connected: {
				iconColor = 'accent100';
				break;
			};
			case I.P2PStatus.NotPossible: {
				message = translate('menuSyncStatusP2PRestricted');
				iconColor = 'darkRed';
				break;
			};
		};

		return {
			id: 'p2p',
			label,
			iconName: 'sync/devices',
			iconColor,
			title: translate('menuSyncStatusInfoP2pTitle'),
			message,
			buttons: [],
			tab: hasDevices ? TAB_P2P : '',
			isOpen: isDevicesOpen,
		};
	};

	const getIconNetwork = (syncStatus) => {
		const { network, syncingCounter, error, status } = syncStatus;
		const buttons: any[] = [];

		let id = '';
		let label = '';
		let title = '';
		let iconName = 'sync/globe';
		let iconColor = '';
		let message = '';
		let isConnected = false;
		let isError = false;
		let isSlow = false;

		switch (status) {
			case I.SyncStatusSpace.Syncing:
			case I.SyncStatusSpace.Synced: {
				isConnected = true;
				iconColor = 'accent100';
				break;
			};

			case I.SyncStatusSpace.Upgrade: {
				isConnected = true;
				isSlow = true;
				iconColor = 'darkOrange';
				break;
			};

			case I.SyncStatusSpace.Error: {
				isError = true;
				iconColor = 'red';
				break;
			};

			case I.SyncStatusSpace.Offline: {
				iconName = 'sync/offline';
			};
		};

		switch (network) {
			case I.SyncStatusNetwork.Anytype: {
				id = 'network';
				label = translate('menuSyncStatusLabelAnyNetwork');
				title = translate('menuSyncStatusInfoNetworkTitle');

				if (isConnected) {
					if (isSlow) {
						message = translate('menuSyncStatusInfoNetworkMessageSyncMightBeSlow');
						buttons.push({ id: 'updateApp', name: translate('menuSyncStatusInfoNetworkMessageErrorUpdateApp') });
					} else
					if (syncingCounter) {
						message = U.String.sprintf(translate('menuSyncStatusInfoNetworkMessageSyncing'), syncingCounter, U.Common.plural(syncingCounter, translate('pluralLCObject')));
					} else {
						message = translate('menuSyncStatusInfoNetworkMessageSynced');
					};
				} else
				if (isError) {
					if (error) {
						message = translate(`menuSyncStatusInfoNetworkMessageError${error}`);
					};

					if (error == I.SyncStatusError.IncompatibleVersion) {
						buttons.push({ id: 'updateApp', name: translate('menuSyncStatusInfoNetworkMessageErrorUpdateApp') });
					} else
					if (error == I.SyncStatusError.StorageLimitExceed) {
						buttons.push({ id: 'upgradeMembership', name: translate('menuSyncStatusInfoNetworkMessageErrorAddMoreStorage') });
					};
				} else {
					message = translate('menuSyncStatusInfoNetworkMessageOffline');
				};

				break;
			};

			case I.SyncStatusNetwork.SelfHost: {
				id = 'self';
				label = translate('menuSyncStatusLabelCustom');
				title = translate('menuSyncStatusInfoSelfTitle');

				switch (status) {
					case I.SyncStatusSpace.Syncing: {
						message = translate('menuSyncStatusInfoSelfMessageSyncing');
						break;
					};

					case I.SyncStatusSpace.Synced: {
						message = translate('commonSynced');
						break;
					};

					case I.SyncStatusSpace.Error: {
						message = translate('menuSyncStatusInfoSelfMessageError');
						break;
					};
				};

				break;
			};

			case I.SyncStatusNetwork.LocalOnly: {
				id = 'localOnly';
				iconName = 'sync/p2p';
				title = translate('menuSyncStatusInfoLocalOnlyTitle');
				message = translate('menuSyncStatusInfoLocalOnlyMessage');
				iconColor = '';
				break;
			};
		};

		return { id, label, iconName, iconColor, title, message, buttons, tab: TAB_NETWORK, isOpen: (tab == TAB_NETWORK) };
	};

	const vaultCheck = U.Common.checkVaultPath(S.Common.dataPath);

	const beforePosition = () => {
		const items = getItems().slice(0, LIMIT);
		const content = U.Dom.select('.content', getContainer());
		const banner = U.Dom.select('.upsellBanner', content);
		const bannerHeight = banner?.offsetHeight ? banner.offsetHeight + BANNER_SPACING : 0;
		const panelHeight = panelRef.current?.offsetHeight ? panelRef.current.offsetHeight + SECTION_GAP : 0;
		const header = U.Dom.select('.syncPanel', content);

		// The heights below count the header as one line; in long translations it wraps onto two.
		const headerExtra = header?.offsetHeight ? Math.max(0, header.offsetHeight - HEADER_HEIGHT) : 0;

		// With a tab open and no objects, the panel fills the menu instead of the empty state.
		let listHeight = 160;
		if (items.length) {
			listHeight = items.length * HEIGHT + 64;
		} else
		if (isPanelShownRef.current) {
			listHeight = PANEL_HEIGHT;
		};

		const height = listHeight + headerExtra + panelHeight + (vaultCheck.unsafe ? WARNING_HEIGHT : 0) + bannerHeight;

		U.Dom.css(content, { height: `${height}px` });
	};

	const scrollToRow = (items: any[], index: number) => {
		if (!listRef.current || !items.length) {
			return;
		};

		const listHeight = listRef.current.props.height;

		let offset = 0;
		let total = 0;

		for (let i = 0; i < items.length; ++i) {
			if (i < index) {
				offset += HEIGHT;
			};
			total += HEIGHT;
		};

		if (offset + HEIGHT < listHeight) {
			offset = 0;
		} else {
			offset -= listHeight / 2 - HEIGHT / 2;
		};

		offset = Math.min(offset, total - listHeight + 16);
		listRef.current.scrollToPosition(offset);
	};

	const items = getItems();
	const icons = getIcons();
	const syncStatus = S.Auth.getSyncStatus(S.Common.space);
	const isRestricted = syncStatus.p2p == I.P2PStatus.NotPossible;
	const iconNetwork = icons.find(it => it.tab == TAB_NETWORK);
	const isNetworkOpen = !!iconNetwork && (tab == TAB_NETWORK);
	const isPanelShown = isDevicesOpen || isNetworkOpen;
	const showPanel = isPanelShown || (hasDevices && isRestricted);

	isPanelShownRef.current = isPanelShown;

	// When this device last found its spaces equal with a node: heart keeps it on this device's row.
	const lastSyncedAt = Number(deviceList?.statuses.find(it => it.isCurrent)?.lastCloudSyncAt) || 0;

	// Open, the panel is what the pill opens into, like a tab. The network pill is the last one,
	// so its tab sits on the panel's right edge.
	const cnPanel = [ 'syncTabPanel' ];
	if (isPanelShown) {
		cnPanel.push('isOpen');
	};
	if (isNetworkOpen) {
		cnPanel.push('isLast');
	};

	// With a tab open, the other pills drop their background.
	const cnIcons = [ 'icons' ];
	if (isPanelShown) {
		cnIcons.push('withOpenTab');
	};

	const PanelIcon = (item) => {
		const { id, iconName, iconColor, label, isOpen } = item;
		const withArrow = !!item.tab;
		const cn = [ 'iconWrapper' ];
		const cni = [ 'inner' ];

		if (iconColor) {
			cn.push(`c-${iconColor}`);
		};

		if (label || withArrow) {
			cni.push('withLabel');
		};

		if (withArrow) {
			cn.push('withArrow');
		};

		if (isOpen) {
			cn.push('isOpen');
		};

		return (
			<div
				id={`icon-${id}`}
				className={cn.join(' ')}
				onClick={e => onPanelIconClick(e, item)}
			>
				<div className="iconBg" />
				<div className={cni.join(' ')}>
					<Icon name={iconName} color={iconColor} />
					{label ? <Label text={label} /> : ''}
					{withArrow ? <Icon name="arrow/chevronDown" className="arrow" color={iconColor} /> : ''}
				</div>
			</div>
		);
	};

	const rowRenderer = ({ index, key, style, parent }) => {
		const item = items[index];

		let content = null;
		if (item.isSection) {
			content = (
				<div className={[ 'sectionName', (index == 0 ? 'first' : '') ].join(' ')} style={style}>
					{item.name}
				</div>
			);
		} else {
			content = (
				<div
					id={`item-${item.id}`}
					className="item sides"
					style={style}
					onClick={e => onContextMenu(e, item)}
					onMouseEnter={() => setActive(item, false)}
					onContextMenu={e => onContextMenu(e, item)}
				>
					<div className="side left" >
						<IconObject object={item} size={20} />
						<div className="info">
							<ObjectName object={item} />
							{item.sizeInBytes ? <span className="size">{U.File.size(item.sizeInBytes)}</span> : ''}
						</div>
					</div>
					<div className="side right">
						<Icon name={U.Data.syncStatusIcon(item.syncStatus)} className={U.Data.syncStatusClass(item.syncStatus)} />
						<Icon name="common/more" className="more" onClick={e => onContextMenu(e, item)} />
					</div>
				</div>
			);
		};

		return (
			<CellMeasurer
				key={key}
				parent={parent}
				cache={cache.current}
				columnIndex={0}
				rowIndex={index}
			>
				{content}
			</CellMeasurer>
		);
	};

	useImperativeHandle(ref, () => ({
		rebind,
		unbind,
		beforePosition,
		getItems,
		getIndex: () => n.current,
		setIndex: (i: number) => n.current = i,
		getListRef: () => listRef.current,
		scrollToRow,
	}), []);

	return (
		<>
			<div className="syncPanel">
				<Title text={translate('menuSyncStatusTitle')} />

				<div className={cnIcons.join(' ')}>
					{icons.map((icon, idx) => <PanelIcon key={idx} {...icon} />)}
				</div>
			</div>

			{showPanel ? (
				<div ref={panelRef} className={cnPanel.join(' ')}>
					{isNetworkOpen ? (
						<MenuSyncStatusNetwork
							message={iconNetwork.message}
							buttons={iconNetwork.buttons}
							lastSyncedAt={lastSyncedAt}
							onResize={() => position()}
						/>
					) : (
						<MenuSyncStatusDevices
							list={deviceList}
							localPeerIds={S.Auth.getLocalPeerIds()}
							isOpen={isDevicesOpen}
							isRestricted={isRestricted}
							menuId={getId()}
							classNameWrap={classNameWrap}
							onResize={() => position()}
							onEditStart={() => unbind()}
							onEditEnd={() => rebind()}
						/>
					)}
				</div>
			) : ''}

			{vaultCheck.unsafe ? (
				<div className="dataLocationWarning" onClick={() => Action.vaultLocationWarning(vaultCheck, { route: analytics.route.syncStatus })}>
					<Icon name="popup/header/warning" className="warning" />
					<Label text={translate('vaultLocationWarningLabel')} />
				</div>
			) : ''}

			<UpsellBanner components={[ 'storage' ]} className="fromSyncMenu" route={analytics.route.syncStatus} />

			{!isLoading && !items.length && !isPanelShown ? (
				<EmptySearch text={emptyText} />
			) : ''}

			{items.length ? (
				<div className="items">
					<InfiniteLoader
						rowCount={items.length}
						isRowLoaded={({ index }) => !!items[index]}
						threshold={20}
						loadMoreRows={() => {}}
					>
						{({ onRowsRendered }) => (
							<AutoSizer className="scrollArea">
								{({ width, height }) => (
									<List
										ref={listRef}
										width={width}
										height={height}
										deferredMeasurmentCache={cache.current}
										rowCount={items.length}
										rowHeight={HEIGHT}
										rowRenderer={rowRenderer}
										onRowsRendered={onRowsRendered}
										scrollToAlignment="center"
										overscanRowCount={20}
									/>
								)}
							</AutoSizer>
						)}
					</InfiniteLoader>
				</div>
			) : ''}
		</>
	);

});

export default MenuSyncStatus;