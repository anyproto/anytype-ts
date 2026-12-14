import React from 'react';

// Outline Wi-Fi: three arcs and a dot, in the 1.25 stroke of the other sync icons.
const Wifi = (props: React.SVGProps<SVGSVGElement>) => (
	<svg viewBox="0 0 20 20" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
		<path d="M7.348 12.348A3.75 3.75 0 0 1 12.652 12.348M5.05 10.05A7 7 0 0 1 14.95 10.05M2.752 7.752A10.25 10.25 0 0 1 17.248 7.752" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
		<circle cx="10" cy="15" r="1" fill="currentColor" />
	</svg>
);

export default Wifi;
