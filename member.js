// Manages who can push. Add --local to use the database behind `bun run dev`.
// The name is public: the page and the API show it next to that member's usage.
//
//   bun run member add <name>     prints a push token, replacing any earlier one
//   bun run member revoke <name>  stops their token working; their usage stays
//   bun run member reset <name>   deletes their usage

import { $ } from "bun";

const args = process.argv.slice(2);
const where = args.includes("--local") ? "--local" : "--remote";
const [command, name] = args.filter((arg) => arg !== "--local");

function fail(message) {
  console.error(message);
  process.exit(1);
}

// The name goes into SQL, so this also keeps quotes out.
if (!["add", "revoke", "reset"].includes(command) || !/^[a-z0-9-]{1,39}$/i.test(name ?? "")) {
  fail("Usage: bun run member add|revoke|reset <name> [--local]\nNames are public, and can have letters, digits and hyphens.");
}

/** Runs statements, returning each one's rows. Windows cuts arguments off at a newline, so use one line. */
async function sql(statements) {
  const { exitCode, stdout, stderr } =
    await $`npx wrangler@4 d1 execute DB ${where} --yes --json --command ${statements}`.nothrow().quiet();
  if (exitCode) fail(`${stdout}${stderr}`);
  return JSON.parse(stdout.toString()).map((result) => result.results);
}

if (command === "add") {
  const token = `tw_${crypto.getRandomValues(new Uint8Array(32)).toHex()}`;
  const hash = new Bun.CryptoHasher("sha256").update(token).digest("hex");
  const upsert = "ON CONFLICT (name) DO UPDATE SET token_hash = excluded.token_hash";
  await sql(`INSERT INTO members (name, token_hash) VALUES ('${name}', '${hash}') ${upsert}`);
  console.log(token);
} else {
  const member = `SELECT id FROM members WHERE name = '${name}'`;
  const change =
    command === "revoke"
      ? `UPDATE members SET token_hash = NULL WHERE name = '${name}'`
      : `DELETE FROM usage WHERE member_id = (${member})`;
  const [found] = await sql(`${member}; ${change}`);
  if (!found.length) fail(`No member called ${name}`);
  console.log(command === "revoke" ? `${name} can no longer push` : `Deleted ${name}'s usage`);
}
