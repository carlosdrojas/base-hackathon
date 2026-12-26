import { cp, rm } from "node:fs/promises";
import { build } from "esbuild";
import { loadCorePack } from "./dist/sim/core-pack.js";
import { loadSeed } from "./dist/response/seed.js";
import { serialize } from "./dist/response/session.js";

const pack = serialize(loadCorePack(loadSeed()));
await rm("dist/site", { recursive: true, force: true });
await cp("public", "dist/site", { recursive: true });
const result = await build({
  entryPoints: ["src/ui/app.ts"],
  outfile: "dist/site/app.js",
  define: { FLEET_PACK: JSON.stringify(pack) },
  bundle: true,
  minify: true,
  target: "es2022",
  metafile: true,
});
for (const path of Object.keys(result.metafile.inputs)) {
  if (path.includes("node_modules/")) throw new Error(`Unexpected browser dependency: ${path}`);
}
