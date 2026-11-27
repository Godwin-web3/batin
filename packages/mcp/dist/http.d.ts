import type { Deps } from "./service.ts";
export declare function serveHttp(deps: Deps, port: number, host?: string): import("http").Server<typeof import("http").IncomingMessage, typeof import("http").ServerResponse>;
