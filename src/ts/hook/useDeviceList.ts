import { useEffect, useRef, useState } from 'react';
import * as I from 'Interface';

const REFRESH_INTERVAL = 10000;

/**
 * The account's devices, from `DeviceList`, kept fresh while the caller is mounted.
 *
 * Refetches on `Event.Device.ListChanged` (dispatched on window as `deviceListChanged`) and every
 * 10 s, because the sync times move without an event. One call runs at a time: a refetch requested
 * meanwhile runs once after it.
 *
 * @returns {I.DeviceList | null} null until the first response. An error or an older middleware
 * gives an empty list with `syncMode = Unknown`.
 */
const useDeviceList = (): I.DeviceList | null => {

	const [ list, setList ] = useState<I.DeviceList | null>(null);
	const isLoading = useRef(false);
	const isPending = useRef(false);
	const isMounted = useRef(true);

	const load = () => {
		if (isLoading.current) {
			isPending.current = true;
			return;
		};

		isLoading.current = true;

		C.DeviceList((message: any) => {
			isLoading.current = false;

			if (!isMounted.current) {
				return;
			};

			if (message.error.code) {
				setList({ statuses: [], syncMode: I.DeviceSyncMode.Unknown });
			} else {
				setList({ statuses: message.statuses || [], syncMode: message.syncMode });
			};

			if (isPending.current) {
				isPending.current = false;
				load();
			};
		});
	};

	useEffect(() => {
		isMounted.current = true;
		load();

		const interval = window.setInterval(load, REFRESH_INTERVAL);

		U.Dom.addEvent(window, 'deviceListChanged', load);

		return () => {
			isMounted.current = false;
			window.clearInterval(interval);
			U.Dom.removeEvent(window, 'deviceListChanged', load);
		};
	}, []);

	return list;

};

export default useDeviceList;
