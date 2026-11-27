import { type PolicyFile } from "./policy.ts";
export declare function home(): string;
export declare const path: (name: string) => string;
export declare function readJson<T>(name: string, fallback: () => T): T;
export declare function writeJson(name: string, value: unknown): void;
export declare const loadPolicy: () => PolicyFile;
export declare const savePolicy: (p: PolicyFile) => void;
export declare function exclusive<T>(f: () => Promise<T>): Promise<T>;
