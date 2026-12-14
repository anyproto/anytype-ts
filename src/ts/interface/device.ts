export enum DeviceKind {
	Unknown					 = 0,
	Phone					 = 1,
	Tablet					 = 2,
	Laptop					 = 3,
	Desktop					 = 4,
	Server					 = 5,
};

export enum DeviceSyncMode {
	Unknown					 = 0,
	Hosted					 = 1,
	P2P						 = 2,
};

export interface DeviceStatus {
	id: string;
	nickname: string;
	model: string;
	chip: string;
	kind: DeviceKind;
	hostname: string;
	platform: string;
	osVersion: string;
	appVersion: string;
	isCurrent: boolean;
	online: boolean;
	active: boolean;
	hidden: boolean;
	lastCloudSyncAt: number;
	lastSyncedAt: number;
	syncing: boolean;
	pendingSince: number;
};

export interface DeviceList {
	statuses: DeviceStatus[];
	syncMode: DeviceSyncMode;
};
