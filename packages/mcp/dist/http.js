// HTTP mode: one server holds the seed; each agent connects with its own key as a bearer token
// and never sees the seed. This is the setup where the limits are a real boundary.
import { createServer } from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { buildServer } from "./server.js";
export function serveHttp(deps, port, host = "127.0.0.1") {
    const srv = createServer(async (req, res) => {
        if (req.url !== "/mcp") {
            res.writeHead(404).end();
            return;
        }
        const auth = req.headers.authorization ?? "";
        const key = auth.startsWith("Bearer ") ? auth.slice(7).trim() : undefined;
        if (!key) {
            res.writeHead(401, { "www-authenticate": "Bearer" }).end(JSON.stringify({ error: "agent key required" }));
            return;
        }
        let body;
        if (req.method === "POST") {
            const chunks = [];
            let size = 0;
            for await (const c of req) {
                size += c.length;
                if (size > 1_000_000) {
                    res.writeHead(413).end();
                    return;
                }
                chunks.push(c);
            }
            try {
                body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            }
            catch {
                res.writeHead(400).end();
                return;
            }
        }
        const server = buildServer(deps, () => key);
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
        res.on("close", () => { transport.close(); server.close(); });
        await server.connect(transport);
        await transport.handleRequest(req, res, body);
    });
    srv.listen(port, host);
    return srv;
}
