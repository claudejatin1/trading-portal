// Type-check shim for the vendored PineTS source (vendor/pinets). PineTS is written for a
// looser compiler config than this app uses, so `tsc` sees it through this loose surface
// while Vite bundles the real source (see vite.config.ts). Only what vela-pinets imports.
/* eslint-disable @typescript-eslint/no-explicit-any */
export declare const PineTS: any;
export type PineTS = any;
export declare const Context: any;
export type Context = any;
export declare const Indicator: any;
export type Indicator = any;
export declare const MapImportResolver: any;
export type MapImportResolver = any;
export declare const resolveImports: any;
