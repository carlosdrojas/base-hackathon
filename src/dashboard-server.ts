// Render and local development serve exactly the files generated for static hosting.
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { extname } from "node:path";

const root = new URL("./site/", import.meta.url);
const redirects = new Set(["/login", "/fleet", "/case", "/technician", "/response"]);
const content: Record<string, string> = {
  ".html": "text/html; charset=utf-8", ".css": "text/css", ".js": "text/javascript",
  ".woff2": "font/woff2", ".txt": "text/plain", ".svg": "image/svg+xml",
};
const port = Number(process.env.PORT || 4173);
createServer(async (req, res) => {
  const path = req.url?.split("?")[0].replace(/\/$/, "") || "/index.html";
  if (redirects.has(path)) return res.writeHead(302, { Location: "/" }).end();
  const type = content[extname(path)];
  if (!type || !/^\/(fonts\/)?[\w-]+\.\w+$/.test(path)) return res.writeHead(404).end();
  try {
    const file = await readFile(new URL(path.slice(1), root));
    res.writeHead(200, { "Content-Type": type }).end(file);
  } catch {
    res.writeHead(404).end();
  }
}).listen(port, process.env.RENDER ? "0.0.0.0" : "127.0.0.1", () => console.log(`ARCA listening on port ${port}`));
