/**
 * Fetches the picture search model once and checks that it is exactly the
 * file the app was tested with. `npm run build` runs this first with --soft:
 * without the file everything else still works, and picture search says that
 * the model is missing. Run `npm run vision:model` to fetch it by hand.
 */
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, existsSync } from "node:fs";
import { mkdir, readdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { VISION } from "../src/lib/visual/model.ts";

const soft = process.argv.includes("--soft");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "public", VISION.file);
const mb = (n) => `${(n / 1e6).toFixed(0)} MB`;

async function right(file) {
  if (!existsSync(file) || (await stat(file)).size !== VISION.bytes) return false;
  const hash = createHash("sha256");
  await pipeline(createReadStream(file), hash);
  return hash.digest("hex") === VISION.sha256;
}

try {
  if (await right(target)) console.log(`Picture search model: here already (${mb(VISION.bytes)}).`);
  else {
    await mkdir(path.dirname(target), { recursive: true });
    const part = `${target}.${process.pid}.part`;
    try {
      const res = await fetch(VISION.from, { signal: AbortSignal.timeout(300_000) });
      if (!res.ok || !res.body) throw new Error(`the download answered ${res.status}`);
      await pipeline(Readable.fromWeb(res.body), createWriteStream(part));
      if (!(await right(part))) throw new Error("the downloaded file is not the expected one, so it was not kept");
      await rename(part, target);
    } finally {
      await rm(part, { force: true });
    }
    // Earlier models are not needed any more.
    for (const f of await readdir(path.dirname(target))) if (f.endsWith(".onnx") && f !== path.basename(target)) await rm(path.join(path.dirname(target), f));
    console.log(`Picture search model: fetched and checked (${mb(VISION.bytes)}).`);
  }
} catch (error) {
  console.warn(`Picture search model: not fetched (${error.message}). Picture search stays closed until "npm run vision:model" succeeds.`);
  if (!soft) process.exitCode = 1;
}
