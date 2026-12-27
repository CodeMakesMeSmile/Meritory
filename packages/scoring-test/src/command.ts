import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { createProvider } from "@meritory/ai";
import { runCommand } from "./main.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));

process.exitCode = await runCommand({
  argv: process.argv.slice(2),
  env: process.env,
  root,
  log: {
    info: (line) => console.log(line),
    error: (line) => console.error(line),
  },
  createScorer: (model, env) =>
    createProvider({ provider: "anthropic", model }, env),
  now: () => new Date(),
  clock: () => performance.now(),
  sleep: async (ms) => {
    await wait(ms);
  },
});
