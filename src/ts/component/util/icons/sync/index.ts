import { registerIcon } from '../registry';
import Devices from './devices';
import Globe from './globe';
import Lock from './lock';
import Offline from './offline';
import P2p from './p2p';
import Wifi from './wifi';

registerIcon('sync/devices', Devices);
registerIcon('sync/globe', Globe);
registerIcon('sync/lock', Lock);
registerIcon('sync/offline', Offline);
registerIcon('sync/p2p', P2p);
registerIcon('sync/wifi', Wifi);
