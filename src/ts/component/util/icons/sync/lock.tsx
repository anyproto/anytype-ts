import React from 'react';

// Small outline lock with a keyhole, drawn for 12px next to small text.
const Lock = (props: React.SVGProps<SVGSVGElement>) => (
	<svg viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg" {...props}>
		<rect x="2" y="4.875" width="8" height="5.5" rx="1.25" stroke="currentColor" strokeWidth="1" />
		<path d="M4 4.875V3.6A2 2 0 0 1 8 3.6V4.875" stroke="currentColor" strokeWidth="1" />
		<circle cx="6" cy="7.625" r="0.75" fill="currentColor" />
	</svg>
);

export default Lock;
