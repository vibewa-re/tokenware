// The API. GET /api/usage and GET /api/members are public; POST /api/usage takes
// one machine's toktrack history. See the README.

import { publicModel } from "./models.js";

const DAY_MS = 86_400_000;
const CACHE_SECONDS = 300;
/** D1 rejects strings over 2 MB. This is decades of daily history. */
const MAX_ROWS_LENGTH = 1_900_000;

const SELECT_USAGE = `
SELECT date, model,
  SUM(requests) AS requests,
  SUM(unpriced_requests) AS unpricedRequests,
  SUM(input_tokens) AS inputTokens,
  SUM(output_tokens) AS outputTokens,
  SUM(cache_read_tokens) AS cacheReadTokens,
  SUM(cache_write_tokens) AS cacheWriteTokens,
  SUM(cost_usd) AS costUsd
FROM usage
WHERE date BETWEEN ?1 AND ?2
  AND (?3 IS NULL OR member_id = (SELECT id FROM members WHERE name = ?3))
GROUP BY date, model
ORDER BY date, model`;

const SELECT_MEMBERS = `
SELECT name FROM members
WHERE id IN (SELECT member_id FROM usage)
ORDER BY name`;

// Pushes repeat the whole history, so rows that haven't changed are left alone:
// D1 bills every row written.
const DELETE_STALE = `
DELETE FROM usage
WHERE member_id = ?1 AND device = ?2
  AND date IN (SELECT value FROM json_each(?3))
  AND (date, model) NOT IN (SELECT value ->> 0, value ->> 1 FROM json_each(?4))`;

const UPSERT_USAGE = `
INSERT INTO usage (member_id, device, date, model, requests, unpriced_requests,
  input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
SELECT ?1, ?2, value ->> 0, value ->> 1, value ->> 2, value ->> 3,
  value ->> 4, value ->> 5, value ->> 6, value ->> 7, value ->> 8
FROM json_each(?3)
WHERE true
ON CONFLICT DO UPDATE SET
  requests = excluded.requests,
  unpriced_requests = excluded.unpriced_requests,
  input_tokens = excluded.input_tokens,
  output_tokens = excluded.output_tokens,
  cache_read_tokens = excluded.cache_read_tokens,
  cache_write_tokens = excluded.cache_write_tokens,
  cost_usd = excluded.cost_usd
WHERE (requests, unpriced_requests, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd)
  IS NOT (excluded.requests, excluded.unpriced_requests, excluded.input_tokens, excluded.output_tokens,
    excluded.cache_read_tokens, excluded.cache_write_tokens, excluded.cost_usd)`;

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const route = ROUTES[url.pathname];
    if (!route) return json({ error: "Not found" }, 404);
    const handler = route[request.method];
    if (!handler) return json({ error: "Method not allowed" }, 405, { Allow: Object.keys(route).join(", ") });
    return handler(request, env, ctx, url);
  },
};

const ROUTES = {
  "/api/usage": { GET: readUsage, POST: pushUsage },
  "/api/members": { GET: readMembers },
};

function json(body, status = 200, headers = {}) {
  return Response.json(body, { status, headers: { "Access-Control-Allow-Origin": "*", ...headers } });
}

/** Answers from Cloudflare's cache, or with `load`'s result. `path` identifies it. */
async function cachedJson(path, url, ctx, load) {
  const key = new URL(path, url).href;
  const cached = await caches.default.match(key);
  if (cached) return cached;

  // Browsers don't keep it, or their copy would add to the edge's age.
  const response = json(await load(), 200, { "Cache-Control": `public, max-age=0, s-maxage=${CACHE_SECONDS}` });
  ctx.waitUntil(caches.default.put(key, response.clone()));
  return response;
}

function readMembers(_request, env, ctx, url) {
  return cachedJson("/api/members", url, ctx, async () => {
    const { results } = await env.DB.prepare(SELECT_MEMBERS).all();
    return { members: results.map(({ name }) => name) };
  });
}

function readUsage(_request, env, ctx, url) {
  const from = url.searchParams.get("from") ?? "0000-01-01";
  const to = url.searchParams.get("to") ?? "9999-12-31";
  if (!isDate(from) || !isDate(to)) return json({ error: "from and to must be dates like 2026-12-31" }, 400);

  const member = url.searchParams.get("member");
  const query = new URLSearchParams({ from, to, ...(member && { member }) });
  return cachedJson(`/api/usage?${query}`, url, ctx, async () => {
    const { results } = await env.DB.prepare(SELECT_USAGE).bind(from, to, member || null).all();
    return { usage: results };
  });
}

async function pushUsage(request, env) {
  const token = request.headers.get("Authorization")?.match(/^Bearer (\S+)$/)?.[1];
  const member =
    token && (await env.DB.prepare("SELECT id FROM members WHERE token_hash = ?").bind(await sha256(token)).first("id"));
  if (!member) return json({ error: "Unknown token" }, 401);

  let push;
  try {
    push = parsePush(await request.json());
  } catch (error) {
    if (error instanceof InvalidPush || error instanceof SyntaxError) return json({ error: error.message }, 400);
    throw error;
  }
  const rows = JSON.stringify(push.rows);
  if (rows.length > MAX_ROWS_LENGTH) return json({ error: "Too much usage for one push" }, 413);

  await env.DB.batch([
    env.DB.prepare(DELETE_STALE).bind(member, push.device, JSON.stringify(push.dates), rows),
    env.DB.prepare(UPSERT_USAGE).bind(member, push.device, rows),
  ]);
  return json({ days: push.dates.length });
}

class InvalidPush extends Error {}

/** Checks a push and flattens it to rows in the order UPSERT_USAGE reads them. */
function parsePush(body) {
  const device = body?.device;
  if (typeof device !== "string" || !/^[0-9a-f-]{36}$/.test(device)) throw new InvalidPush("device must be a UUID");
  if (!Array.isArray(body.days)) throw new InvalidPush("days must be an array");

  // The day may already be tomorrow for a member east of UTC. Anything outside
  // these bounds is a log entry with a broken timestamp.
  const latest = new Date(Date.now() + DAY_MS).toISOString().slice(0, 10);
  const dates = new Set();
  const rows = new Map();
  for (const day of body.days) {
    if (!isDate(day?.date)) throw new InvalidPush("every day needs a date like 2026-12-31");
    if (typeof day.models !== "object" || !day.models) throw new InvalidPush(`${day.date} needs models`);
    if (day.date < "2020-01-01" || day.date > latest) continue;
    dates.add(day.date);

    for (const [name, usage] of Object.entries(day.models)) {
      const amount = (field, valid = Number.isSafeInteger) => {
        const value = usage?.[field];
        if (!valid(value) || value < 0) throw new InvalidPush(`${day.date} has a model with an invalid ${field}`);
        return value;
      };
      const requests = amount("count");
      const input = amount("input_tokens");
      // toktrack counts reasoning apart from output; both are billed as output.
      const output = amount("output_tokens") + amount("reasoning_tokens");
      const cacheRead = amount("cache_read_tokens");
      const cacheWrite = amount("cache_creation_tokens");
      const cost = amount("cost_usd", Number.isFinite);
      const tokens = input + output + cacheRead + cacheWrite;
      if (!tokens && !cost) continue;

      // toktrack reports models it has no price for as costing 0.
      const row = [requests, cost ? 0 : requests, input, output, cacheRead, cacheWrite, cost];
      const model = publicModel(name);
      const key = `${day.date} ${model}`;
      const sum = rows.get(key);
      if (sum) row.forEach((value, i) => (sum[i + 2] += value));
      else rows.set(key, [day.date, model, ...row]);
    }
  }
  return { device, dates: [...dates], rows: [...rows.values()] };
}

function isDate(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().startsWith(value);
}

async function sha256(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return new Uint8Array(digest).toHex();
}
