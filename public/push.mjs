#!/usr/bin/env node
// Pushes this machine's token usage to Tokenware. Needs Node 18 or later.
//
//   node push.mjs            asks for your token the first time, then remembers it
//   node push.mjs --dry-run  prints what would be sent, and sends nothing
//
// Usage comes from `npx toktrack`. What leaves your machine is a random id for
// it and, per day and model: request count, token counts and cost. No prompts,
// project names or paths. The page shows these publicly under the name your token
// was made for. Pushing again updates what's there, so run it as often as you like.

import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline/promises";

const URL = process.env.TOKENWARE_URL ?? "https://tokenware.vibewa.re";
const CONFIG = join(homedir(), ".config", "tokenware.json");
const FIELDS = [
  "count",
  "input_tokens",
  "output_tokens",
  "reasoning_tokens",
  "cache_read_tokens",
  "cache_creation_tokens",
  "cost_usd",
];

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readConfig() {
  try {
    return JSON.parse(readFileSync(CONFIG, "utf8"));
  } catch (error) {
    if (error.code === "ENOENT") return {};
    fail(`Can't read ${CONFIG}: ${error.message}`);
  }
}

function writeConfig(config) {
  mkdirSync(dirname(CONFIG), { recursive: true });
  writeFileSync(CONFIG, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
}

async function askToken() {
  if (!process.stdin.isTTY) fail("No token yet. Run this once in a terminal, or set TOKENWARE_TOKEN.");
  const prompt = createInterface({ input: process.stdin, output: process.stdout });
  const token = (await prompt.question("Tokenware token: ")).trim();
  prompt.close();
  return token || fail("A token is needed to push.");
}

/** Local usage only: machines toktrack reads over SSH push their own. */
function readUsage() {
  let output;
  try {
    output = execSync("npx -y toktrack@2 daily --json --local-only", {
      encoding: "utf8",
      maxBuffer: 1 << 28,
      stdio: ["ignore", "pipe", "inherit"],
    });
  } catch {
    fail("toktrack failed, so nothing was pushed.");
  }
  return JSON.parse(output).map(({ date, models }) => ({
    date,
    models: Object.fromEntries(
      Object.entries(models).map(([model, usage]) => [
        model,
        Object.fromEntries(FIELDS.map((field) => [field, usage[field]])),
      ]),
    ),
  }));
}

if (process.argv.includes("--dry-run")) {
  console.log(JSON.stringify(readUsage(), null, 2));
  process.exit();
}

const saved = readConfig();
const token = process.env.TOKENWARE_TOKEN ?? saved.token ?? (await askToken());
// Usage is stored per device. Losing this id would count the machine twice, so
// it's saved before anything is sent.
const device = saved.device ?? randomUUID();
if (!saved.device) writeConfig({ ...saved, device });

const days = readUsage();
const response = await fetch(`${URL}/api/usage`, {
  method: "POST",
  headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
  body: JSON.stringify({ device, days }),
}).catch((error) => fail(`Can't reach ${URL}: ${error.cause?.message ?? error.message}`));

if (response.status === 401) {
  // Forget it, so the next run asks for a new one.
  if (token === saved.token) writeConfig({ device });
  fail("Tokenware doesn't recognise that token. Ask for a new one and run this again.");
}
if (!response.ok) fail(`Push failed (${response.status}): ${await response.text()}`);

if (!process.env.TOKENWARE_TOKEN && token !== saved.token) writeConfig({ device, token });
const { days: count } = await response.json();
console.log(`Pushed ${count} ${count === 1 ? "day" : "days"} of usage.`);
