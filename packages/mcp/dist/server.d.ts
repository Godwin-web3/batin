import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type Deps } from "./service.ts";
export declare const VERSION = "0.1.0";
export declare function buildServer(deps: Deps, agentKey: () => string | undefined): McpServer;
