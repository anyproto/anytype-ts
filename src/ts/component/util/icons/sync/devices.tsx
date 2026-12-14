import React from 'react';

// A laptop with a phone in front of its right corner: the laptop is cut 1px around the phone.
const Devices = (props: React.SVGProps<SVGSVGElement>) => (
	<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
		<mask id="sync-devices-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="20" height="20">
			<rect width="20" height="20" fill="white" />
			<rect x="12.125" y="6.375" width="7.5" height="10.75" rx="2.75" fill="black" />
		</mask>
		<g mask="url(#sync-devices-mask)">
			<rect x="3.25" y="4.625" width="11.75" height="7.75" rx="0.875" stroke="currentColor" strokeWidth="1.25" />
			<rect x="1.375" y="11.625" width="15.5" height="1.5" rx="0.75" fill="currentColor" />
		</g>
		<rect x="13.75" y="8" width="4.25" height="7.5" rx="1.125" stroke="currentColor" strokeWidth="1.25" />
	</svg>
);

export default Devices;
