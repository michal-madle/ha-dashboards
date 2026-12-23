// Static server of the card tests: the repository root (the built bundle in dist/, the harnesses, the fonts in
// node_modules). PORT overrides the port; CARD_BUNDLE serves another build under the same address (coverage).
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname, join, normalize, resolve } from "node:path";

const TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
};
const base = resolve(".");
const port = Number(process.env.PORT ?? 4174);
const bundle = process.env.CARD_BUNDLE ? resolve(base, process.env.CARD_BUNDLE) : undefined;

createServer(async (request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url ?? "/", "http://x").pathname));
  const file = bundle && path === "/dist/ha-dashboards.js" ? bundle : join(base, path);
  if (!file.startsWith(base)) {
    response.writeHead(403).end();
    return;
  }
  try {
    const body = await readFile(file);
    response.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
    response.end(body);
  } catch {
    response.writeHead(404).end("Not found");
  }
}).listen(port, "127.0.0.1", () => console.log(`Test server on http://127.0.0.1:${port}`));
