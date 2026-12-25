// Prints the stage for every frame of a take as JSON (src/lib/stageFrames.ts), for the Python checks.
// Usage: node evals/stage-frames.mjs <take folder> <clip seconds> <clip width> <clip height> [fps]
// Seconds and size are those of the stage recording sent with the take, not of the take that came back.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { runnerImport } from "vite";

const [folder, ...numbers] = process.argv.slice(2);
const [seconds, width, height, fps = 24] = numbers.map(Number);
if (!folder || ![seconds, width, height, fps].every((n) => n > 0 && Number.isFinite(n))) {
  console.error("Usage: node evals/stage-frames.mjs <take folder> <clip seconds> <clip width> <clip height> [fps]");
  process.exit(2);
}

/** A JSON file from the take folder, or null when it isn't there. */
async function read(name) {
  try {
    return JSON.parse(await readFile(path.join(folder, name), "utf-8"));
  } catch (err) {
    if (err.code === "ENOENT") return null;
    throw err;
  }
}

const take = await read("take.json");
if (!take) {
  console.error(`No take.json in ${folder}`);
  process.exit(2);
}

const src = path.resolve(import.meta.dirname, "../src");
const { module } = await runnerImport(path.join(src, "lib/stageFrames.ts"), {
  configFile: false,
  logLevel: "error",
  resolve: { alias: { "@": src } },
});
const result = module.stageFrames({
  stage: await read("stage.json"),
  clip: { seconds, aspect: width / height },
  // Nothing in the app writes this yet; add it to take.json by hand for a take you know was hand-moved.
  cameraMovedByHand: take.cameraMovedByHand === true,
  fps,
});
process.stdout.write(JSON.stringify(result) + "\n");
