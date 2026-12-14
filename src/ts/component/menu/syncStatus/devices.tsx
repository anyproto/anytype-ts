import React, { forwardRef, useState, useEffect, useRef } from 'react';
import { Icon, Input, Label } from 'Component';
import * as I from 'Interface';
import {
	groupDevices, deviceBaseName, deviceIdSuffix, deviceDuplicateNames, deviceRowStatus, deviceWarningSince,
	deviceIsLan, deviceKindIcon, DeviceStatusKey, DeviceRowStatus,
} from 'Lib/util/device';

const NAME_LIMIT = 128;
const KIND_KEYS = [ I.DeviceKind.Unknown, I.DeviceKind.Phone, I.DeviceKind.Tablet, I.DeviceKind.Laptop, I.DeviceKind.Desktop, I.DeviceKind.Server ];

interface Props {
	list: I.DeviceList;
	localPeerIds: Set<string>;
	isOpen: boolean;
	isRestricted: boolean;
	menuId?: string;
	classNameWrap?: string;
	onResize?: () => void;
	onEditStart?: () => void;
	onEditEnd?: () => void;
};

const MenuSyncStatusDevices = forwardRef<HTMLDivElement, Props>((props, ref) => {

	const { list, localPeerIds, isOpen, isRestricted, menuId, classNameWrap, onResize, onEditStart, onEditEnd } = props;
	const { statuses, syncMode } = list;
	const [ editId, setEditId ] = useState('');
	const [ showHidden, setShowHidden ] = useState(false);
	const [ showInactive, setShowInactive ] = useState(false);
	const editValue = useRef('');
	const editingId = useRef('');
	const groups = groupDevices(statuses);
	const duplicates = deviceDuplicateNames(statuses);

	useEffect(() => {
		onResize?.();
	}, [ isOpen, showHidden, showInactive, statuses.length, editId ]);

	const reload = () => {
		U.Dom.eventDispatch(window, 'deviceListChanged');
	};

	const onError = (message: any) => {
		if (message.error.code && message.error.description) {
			Preview.toastShow({ text: message.error.description });
		};
	};

	const getName = (item: I.DeviceStatus): { name: string, suffix: string } => {
		const base = deviceBaseName(item);
		const kind = KIND_KEYS.includes(item.kind) ? item.kind : I.DeviceKind.Unknown;
		const suffix = (!base || duplicates.has(base)) ? deviceIdSuffix(item.id) : '';

		return { name: base || translate(`menuSyncStatusDeviceKind${kind}`), suffix };
	};

	const getStatusText = (status: DeviceRowStatus): string => {
		if (status.key == DeviceStatusKey.LastSynced) {
			const diff = Math.max(0, U.Date.now() - status.time);

			if (diff < 60) {
				return translate('menuSyncStatusDeviceLastSyncedJustNow');
			};
			return U.String.sprintf(translate('menuSyncStatusDeviceLastSynced'), U.Date.duration(diff));
		};

		return translate(`menuSyncStatusDevice${status.key}`);
	};

	const getWarningText = (t: number): string => {
		const time = U.Date.isToday(t) ? U.Date.timeWithFormat(S.Common.timeFormat, t) : U.Date.dateWithFormat(S.Common.dateFormat, t);
		return U.String.sprintf(translate('menuSyncStatusDeviceWarning'), time);
	};

	const onEdit = (item: I.DeviceStatus) => {
		editingId.current = item.id;
		editValue.current = item.nickname;
		setEditId(item.id);
		onEditStart?.();
	};

	const onEditSave = (item: I.DeviceStatus) => {
		// Enter and Escape unmount the input, which blurs it: only the first of them counts.
		if (editingId.current != item.id) {
			return;
		};

		editingId.current = '';

		const name = editValue.current.trim().substring(0, NAME_LIMIT);

		setEditId('');
		onEditEnd?.();

		if (name == item.nickname) {
			return;
		};

		C.DeviceSetName(item.id, name, (message: any) => {
			onError(message);
			reload();
		});
	};

	const onEditCancel = () => {
		editingId.current = '';
		setEditId('');
		onEditEnd?.();
	};

	const onEditKeyDown = (e: any, item: I.DeviceStatus) => {
		keyboard.shortcut('enter', e, () => {
			e.preventDefault();
			e.stopPropagation();
			onEditSave(item);
		});

		keyboard.shortcut('escape', e, () => {
			e.preventDefault();
			e.stopPropagation();
			onEditCancel();
		});
	};

	const onSetHidden = (item: I.DeviceStatus, hidden: boolean) => {
		C.DeviceSetHidden(item.id, hidden, (message: any) => {
			onError(message);
			reload();
		});
	};

	const onContextMenu = (e: any, item: I.DeviceStatus) => {
		e.preventDefault();
		e.stopPropagation();

		const nodeId = `device-${U.Common.esc(item.id)}`;
		const node = U.Dom.get(`device-${item.id}`);
		const options: any[] = [
			{ id: 'rename', name: translate('menuSyncStatusDeviceRename') },
		];

		if (!item.isCurrent) {
			options.push(item.hidden ?
				{ id: 'show', name: translate('menuSyncStatusDeviceShow') } :
				{ id: 'hide', name: translate('menuSyncStatusDeviceHide') }
			);
		};

		options.push({ id: 'copyId', name: translate('menuSyncStatusDeviceCopyId') });

		S.Menu.open('select', {
			classNameWrap,
			element: menuId ? `#${menuId} #${nodeId}` : `#${nodeId}`,
			horizontal: I.MenuDirection.Center,
			offsetY: 4,
			onOpen: () => U.Dom.addClass(node, 'hover'),
			onClose: () => U.Dom.removeClass(node, 'hover'),
			data: {
				options,
				onSelect: (e: any, option: any) => {
					switch (option.id) {
						case 'rename': {
							onEdit(item);
							break;
						};

						case 'hide':
						case 'show': {
							onSetHidden(item, option.id == 'hide');
							break;
						};

						case 'copyId': {
							U.Common.copyToast(translate('menuSyncStatusDeviceId'), item.id);
							break;
						};
					};
				},
			},
		});
	};

	const renderRow = (item: I.DeviceStatus) => {
		const { name, suffix } = getName(item);
		const status = deviceRowStatus(item, syncMode);
		const warningSince = deviceWarningSince(item, syncMode);
		const isLan = deviceIsLan(item, localPeerIds);
		const isEditing = editId == item.id;
		const cn = [ 'item', 'device' ];
		const cns = [ 'status' ];

		if (item.hidden) {
			cn.push('isHidden');
		};
		if (isEditing) {
			cn.push('isEditing');
		};
		if (status.isAccent) {
			cns.push('isAccent');
		};

		return (
			<div
				key={item.id}
				id={`device-${item.id}`}
				className={cn.join(' ')}
				onContextMenu={e => onContextMenu(e, item)}
			>
				<div className="sides">
					<div className="side left">
						<Icon name={deviceKindIcon(item.kind)} className="kind" />
						{isEditing ? (
							<Input
								value={item.nickname}
								placeholder={name}
								maxLength={NAME_LIMIT}
								focusOnMount={true}
								onKeyDown={e => onEditKeyDown(e, item)}
								onChange={(e, v) => editValue.current = v}
								onBlur={() => onEditSave(item)}
							/>
						) : (
							<div className="info">
								<div className="name">{name}</div>
								{suffix ? <div className="suffix">{suffix}</div> : ''}
							</div>
						)}
					</div>
					{!isEditing ? (
						<div className="side right">
							<div className={cns.join(' ')}>
								{isLan ? <Icon name="sync/wifi" className="lan" tooltipParam={{ text: translate('menuSyncStatusDeviceLan') }} /> : ''}
								<span>{getStatusText(status)}</span>
							</div>
							<Icon name="common/more" className="more" onClick={e => onContextMenu(e, item)} />
						</div>
					) : ''}
				</div>
				{warningSince ? <div className="warning">{getWarningText(warningSince)}</div> : ''}
			</div>
		);
	};

	const renderToggle = (id: string, text: string, isToggleOpen: boolean, onClick: () => void) => {
		const cn = [ 'item', 'toggle' ];

		if (isToggleOpen) {
			cn.push('isOpen');
		};

		return (
			<div id={`device-toggle-${id}`} className={cn.join(' ')} onClick={onClick}>
				<Label text={text} />
				<Icon name="arrow/chevron" className="arrow" />
			</div>
		);
	};

	const countText = (key: string, n: number): string => {
		return U.String.sprintf(translate(key), n, U.Common.plural(n, translate('pluralDevice')));
	};

	if (!isOpen && !isRestricted) {
		return null;
	};

	return (
		<div ref={ref} className="syncDevices">
			{isRestricted ? <Label className="restricted" text={translate('menuSyncStatusP2PRestricted')} /> : ''}

			{isOpen ? (
				<>
					<div className="rows">
						{groups.visible.map(renderRow)}
					</div>

					{groups.hidden.length ? (
						<>
							{renderToggle('hidden', countText('menuSyncStatusDeviceHidden', groups.hidden.length), showHidden, () => setShowHidden(!showHidden))}
							{showHidden ? (
								<div className="rows">
									{groups.hidden.map(renderRow)}
								</div>
							) : ''}
						</>
					) : ''}

					{groups.inactive.length ? (
						<>
							{renderToggle('inactive', countText('menuSyncStatusDeviceInactive', groups.inactive.length), showInactive, () => setShowInactive(!showInactive))}
							{showInactive ? (
								<div className="rows">
									{groups.inactive.map(renderRow)}
								</div>
							) : ''}
						</>
					) : ''}
				</>
			) : ''}
		</div>
	);

});

export default MenuSyncStatusDevices;
