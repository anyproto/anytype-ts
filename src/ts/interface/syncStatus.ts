export enum SyncStatusSpace {
	Synced					 = 0,
	Syncing					 = 1,
	Error					 = 2,
	Offline					 = 3,
	Upgrade		 			 = 4,
};

export enum SyncStatusObject {
	Synced					 = 0,
	Syncing					 = 1,
	Error					 = 2,
	Queued 		 			 = 3,
};

export enum SyncStatusNetwork {
	Anytype					 = 0,
	SelfHost				 = 1,
	LocalOnly				 = 2,
};

export enum SyncStatusError {
	None 		 			 = 0,
	StorageLimitExceed 		 = 1,
	IncompatibleVersion		 = 2,
	NetworkError 			 = 3,
	Oversized 				 = 4,
};

export interface SyncStatus {
	id: string;
	status: SyncStatusSpace;
	network: SyncStatusNetwork;
	error: SyncStatusError;
	p2p: P2PStatus;
	syncingCounter: number;
	devicesCounter: number;
	notSyncedCounter: number;
	localPeerIds?: string[];
};

export enum P2PStatus {
	NotConnected 	= 0,
	NotPossible 	= 1,
	Connected 		= 2,
};

export interface P2PSyncStatus {
	id: string;
	status: P2PStatus;
};

export interface NotSyncedFiles {
	total: number;
	files: { spaceId: string, counter: number }[];
};
