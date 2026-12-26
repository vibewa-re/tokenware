# Tokenware

Tracks what Vibeware members spend on AI tokens and shows it at [tokenware.vibewa.re](https://tokenware.vibewa.re).

Costs are what the usage would cost at public API prices, as worked out by [toktrack](https://github.com/mag123c/toktrack). They aren't what anyone was billed.

## Push your usage

You need [Node](https://nodejs.org) 18 or later and a token from whoever runs Tokenware.

```sh
curl -O https://tokenware.vibewa.re/push.mjs
node push.mjs
```

It asks for your token the first time and keeps it in `~/.config/tokenware.json`. Add `--dry-run` to see what would be sent.

Run it on every machine you use, as often as you like: each push replaces what that machine sent before for the same days. To push every hour, add this to your crontab:

```
0 * * * * node ~/push.mjs
```

Keep `~/.config/tokenware.json`. It also holds the machine's id, and without it the next push counts as a new machine and your usage doubles. If that happens, ask for a `reset` (see [Members](#members)) and push again from each machine.

## What's public

Each member's name, and per day and model their requests, tokens and cost. The name is whatever their token was made for, so it can be a GitHub username or an alias.

Machine ids are stored but never returned. Prompts, project names and paths are never sent. Model names can be private too (fine-tunes, local files, custom deployments), so any that isn't from a known public family is stored as `other`. To add a family, edit `src/models.js`; the next push fills in its history.

## API

Reading needs no token and works from any origin. Answers are cached for five minutes.

### `GET /api/usage`

One entry per day and model, summed over members and sorted by date.

| Parameter | |
| --- | --- |
| `from`, `to` | First and last day to include, like `2026-12-31`. Both optional. |
| `member` | Only this member's usage. Optional. |

```json
{
  "usage": [
    {
      "date": "2026-12-26",
      "model": "claude-opus-5-5",
      "requests": 72,
      "unpricedRequests": 0,
      "inputTokens": 162,
      "outputTokens": 45949,
      "cacheReadTokens": 6160955,
      "cacheWriteTokens": 164958,
      "costUsd": 3.471483
    }
  ]
}
```

`inputTokens` leaves out cached input, and `outputTokens` includes reasoning. `unpricedRequests` used a model toktrack has no price for, so they add nothing to `costUsd`. Days are in each member's own timezone.

### `GET /api/members`

The names `member` accepts: everyone with usage.

```json
{ "members": ["Neppkun"] }
```

### `POST /api/usage`

What `push.mjs` calls. Needs `Authorization: Bearer <token>`.

```json
{ "device": "<a UUID that stays the same for this machine>", "days": [] }
```

`days` is the output of `npx toktrack daily --json --local-only`. Days that aren't in a push are left as they were.

## Members

```sh
bun run member add <name>     # prints a push token, replacing any earlier one
bun run member revoke <name>  # stops their token working; their usage stays
bun run member reset <name>   # deletes their usage
```

These change the live database. Add `--local` for the development one.

## Develop

Needs [Bun](https://bun.sh) and Node. There are no dependencies to install.

```sh
bun run dev                        # http://localhost:8787, with a local database
bun run member add <name> --local
TOKENWARE_URL=http://localhost:8787 TOKENWARE_TOKEN=<token> node public/push.mjs
bun run test
```

## Deploy

Tokenware is a Cloudflare Worker with a D1 database. The first time, create the database and add the `database_id` it prints to `d1_databases` in `wrangler.jsonc`:

```sh
npx wrangler d1 create tokenware
```

Then, and for every later deploy:

```sh
bun run deploy
```

This also applies new migrations. Pushing to GitHub doesn't deploy.

## Files

- `src/worker.js`: the API
- `src/models.js`: decides which model names are public
- `migrations/`: the database schema
- `member.js`: adds and removes members
- `public/`: the page, and `push.mjs`

The font is [Jersey 10](https://github.com/scfried/soft-type-jersey), under the [SIL Open Font License](public/fonts/OFL.txt).
