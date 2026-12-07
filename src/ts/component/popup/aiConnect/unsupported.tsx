import React from 'react';
import * as I from 'Interface';
import AiAppIcon from 'Component/util/aiAppIcon';
import { unsupportedKey } from 'Lib/aiConnect/steps';
import { tr } from './text';

export interface AiConnectOffer {
	appId: I.AiAppId;
	name: string;
	installed: boolean;
	getUrl?: string;
};

export interface AiConnectUnsupportedProps {
	appId: I.AiAppId;
	appName: string;
	icon?: string;
	/** The cards this one points to, in the catalog's order */
	offers: AiConnectOffer[];
	onConnect: (appId: I.AiAppId) => void;
	onGet: (url: string) => void;
	onClose: () => void;
};

/** A card Anytype can't connect: why, and the app to use instead (§5.7) */
const AiConnectUnsupported = ({ appId, appName, icon, offers, onConnect, onGet, onClose }: AiConnectUnsupportedProps) => {
	const installed = offers.filter(it => it.installed);
	const first = offers[0];
	const get = (!installed.length && first?.getUrl) ? first : null;
	const hasPrimary = !!installed.length || !!get;
	// Close and two or more Connect buttons don't fit one row: they stack full-width, the primary on top
	const isStacked = (installed.length > 1);
	const closeCn = [ 'button', (hasPrimary ? 'blank' : 'black') ];
	const buttonsCn = [ 'apiKeyButtons', (isStacked ? 'isStacked' : '') ];

	const close = <button key="close" type="button" className={closeCn.join(' ')} data-primary={hasPrimary ? undefined : 'true'} onClick={onClose}>{translate('commonClose')}</button>;
	const others = installed.slice(1).map(it => (
		<button key={it.appId} type="button" className="button blank" onClick={() => onConnect(it.appId)}>{tr('aiConnectTitle', it.name)}</button>
	));

	let primary = null;
	if (installed.length) {
		primary = <button key={installed[0].appId} type="button" className="button black" data-primary="true" onClick={() => onConnect(installed[0].appId)}>{tr('aiConnectTitle', installed[0].name)}</button>;
	} else
	if (get) {
		primary = <button key="get" type="button" className="button black" data-primary="true" onClick={() => onGet(get.getUrl)}>{tr('aiConnectGetApp', get.name)}</button>;
	}

	// The DOM follows the visual order, so Tab walks the buttons as they read
	const buttons = isStacked ? [ primary, ...others, close ] : [ close, ...others, primary ];

	return (
		<div className="apiKeyEditor aiConnectUnsupported">
			<div className="aiConnectHead">
				<AiAppIcon appId={appId} name={appName} icon={icon} />
				<h2 className="title">{appName}</h2>
			</div>
			<p className="description">{translate(unsupportedKey(appId))}</p>
			<div className={buttonsCn.join(' ')}>{buttons}</div>
		</div>
	);
};

export default AiConnectUnsupported;
