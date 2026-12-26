// Downloads the toktrack build that goes in the app, unless it's already there.
// Tauri runs this before each build. To update toktrack, change the version and
// the checksums, which GitHub lists on the release.

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const VERSION = "2.23.0";
const BUILDS = {
  "x86_64-pc-windows-msvc": ["win32-x64.exe", "bd98a8f615df7525061378a0b72287cce59048251e1c82fee1dd048f84891771"],
  "aarch64-apple-darwin": ["darwin-arm64", "1c5c2698e5702e67902587ce740d362ee8c255f4b038caf8f01149c5cfd16f50"],
  "x86_64-apple-darwin": ["darwin-x64", "097ace7326045f2d54972084f442f2dceb8b6324789d2754d4bb78ed462756a9"],
  "x86_64-unknown-linux-gnu": ["linux-x64", "2741e449e3836b5873062d3071a610ca03192dfee710472241dcb2b5b89137a6"],
  "aarch64-unknown-linux-gnu": ["linux-arm64", "0bc61f23262acb74636b57f526eba684a15baf095bb05bf2c0eb369df6bab0d1"],
};

const target =
  process.env.TAURI_ENV_TARGET_TRIPLE ?? execFileSync("rustc", ["--print", "host-tuple"], { encoding: "utf8" }).trim();
const build = BUILDS[target];
if (!build) throw new Error(`toktrack has no build for ${target}`);
const [name, checksum] = build;

// Tauri finds the file by this suffix, and drops it in the app.
const path = new URL(`binaries/tokenware-toktrack-${target}${name.endsWith(".exe") ? ".exe" : ""}`, import.meta.url);
const sha256 = (data) => createHash("sha256").update(data).digest("hex");

if (!existsSync(path) || sha256(readFileSync(path)) !== checksum) {
  const url = `https://github.com/mag123c/toktrack/releases/download/v${VERSION}/toktrack-${name}`;
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const data = Buffer.from(await response.arrayBuffer());
  if (sha256(data) !== checksum) throw new Error(`${url} doesn't match its checksum`);
  mkdirSync(new URL(".", path), { recursive: true });
  writeFileSync(path, data, { mode: 0o755 });
  console.log(`Downloaded toktrack ${VERSION} for ${target}`);
}
