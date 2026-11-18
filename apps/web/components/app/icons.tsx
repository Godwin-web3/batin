// Batin icons: 24-unit grid, 1.5 stroke, square caps and mitred joins, no fills except the nuqta.
const P = (p: React.SVGProps<SVGSVGElement>) => ({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "square" as const, strokeLinejoin: "miter" as const, "aria-hidden": true, focusable: "false" as const, ...p });
type I = React.SVGProps<SVGSVGElement>;
export const IconIn = (p: I) => (<svg {...P(p)}><path d="M12 3v11" /><path d="M7.5 9.5 12 14l4.5-4.5" /><path d="M4 17v3h16v-3" /></svg>);
export const IconOut = (p: I) => (<svg {...P(p)}><path d="M12 14V3" /><path d="M7.5 7.5 12 3l4.5 4.5" /><path d="M4 17v3h16v-3" /></svg>);
export const IconSend = (p: I) => (<svg {...P(p)}><path d="M6 18 18 6" /><path d="M9 6h9v9" /></svg>);
export const IconReceive = (p: I) => (<svg {...P(p)}><path d="M18 6 6 18" /><path d="M15 18H6V9" /></svg>);
export const IconLink = (p: I) => (<svg {...P(p)}><path d="M10 14 14 10" /><path d="M8.5 11.5 6 14a3 3 0 0 0 4 4l2.5-2.5" /><path d="M15.5 12.5 18 10a3 3 0 0 0-4-4l-2.5 2.5" /></svg>);
export const IconGear = (p: I) => (<svg {...P(p)}><path d="M4 7h10" /><path d="M18 7h2" /><path d="M4 17h2" /><path d="M10 17h10" /><path d="M14 4.5v5h4v-5z" /><path d="M6 14.5v5h4v-5z" /></svg>);
export const IconBack = (p: I) => (<svg {...P(p)}><path d="M20 12H5" /><path d="M10.5 6.5 5 12l5.5 5.5" /></svg>);
export const IconClose = (p: I) => (<svg {...P(p)}><path d="M6 6l12 12M18 6 6 18" /></svg>);
export const IconShare = (p: I) => (<svg {...P(p)}><path d="M12 3v12" /><path d="M8 7l4-4 4 4" /><path d="M8 11H5v10h14V11h-3" /></svg>);
export const IconCopy = (p: I) => (<svg {...P(p)}><path d="M8 8h12v12H8z" /><path d="M16 4H4v12" /></svg>);
export const IconLock = (p: I) => (<svg {...P(p)}><path d="M5 11h14v10H5z" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>);
export const IconSync = (p: I) => (<svg {...P(p)}><path d="M19 8a7.5 7.5 0 0 0-13.5 1" /><path d="M19 3.5V8h-4.5" /><path d="M5 16a7.5 7.5 0 0 0 13.5-1" /><path d="M5 20.5V16h4.5" /></svg>);
export const IconEye = (p: I) => (<svg {...P(p)}><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" /><path d="M12 9.5 14.5 12 12 14.5 9.5 12z" /></svg>);
export const IconConceal = (p: I) => (<svg {...P(p)}><path d="M2.5 12h19" /><path d="M12 15l2.5 2.5L12 20l-2.5-2.5z" fill="currentColor" stroke="none" /></svg>);
export const IconList = (p: I) => (<svg {...P(p)}><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4.5 4.8 5.7 6 4.5 7.2 3.3 6zM4.5 10.8 5.7 12l-1.2 1.2L3.3 12zM4.5 16.8 5.7 18l-1.2 1.2L3.3 18z" fill="currentColor" stroke="none" /></svg>);
