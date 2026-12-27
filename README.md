# Tokenware

Tracks what a group of people spend on AI tokens, across Claude Code, Codex, Gemini CLI and [the other tools toktrack reads](https://github.com/mag123c/toktrack#supported-ai-clis). Members push their usage from a tray app or a script, and a public page shows the totals.

You host it yourself on Cloudflare. See it running at [tokens.vibewa.re](https://tokens.vibewa.re).

Costs are what the usage would cost at public API prices, as worked out by toktrack. They aren't what anyone was billed.

- [Push your usage](#push-your-usage) to a server someone else runs
- [Host a server](#host-a-server) for your own group
- [API](#api)

## Push your usage

You need two things from whoever runs the server: its address, called the endpoint, and a token. Your usage will be public under the name your token was made for. See [What's public](#whats-public).

### Tray app

Download it from [Releases](https://github.com/vibewa-re/tokenware/releases/latest):

| | x64 | ARM64 |
| --- | --- | --- |
| Windows | `Tokenware-windows-x64.exe` | the x64 one |
| macOS | `Tokenware-macos-x64.dmg` | `Tokenware-macos-arm64.dmg` |
| Linux | `Tokenware-linux-x64.AppImage` or `.deb` | `Tokenware-linux-arm64.AppImage` or `.deb` |

The builds aren't signed, so the first start needs a confirmation: on Windows choose **More info**, then **Run anyway**; on macOS go to **System Settings → Privacy & Security** and choose **Open Anyway**.

Click its tray icon to enter the endpoint and token, or to change them later. It then pushes every 10 minutes. Right-click the icon and turn on **Start at login** to keep it running, or **Use monochrome icon** for a plain T.

The app downloads [toktrack](https://github.com/mag123c/toktrack) from its GitHub releases the first time it pushes, and checks for a newer version once a day.

On Linux the icon needs a desktop with tray support. GNOME needs the [AppIndicator extension](https://extensions.gnome.org/extension/615/appindicator-support/). If a click opens the menu instead, choose **Settings** there.

### Script

For servers, or if you'd rather not install anything. It needs [Node](https://nodejs.org) 18 or later, and every server has a copy:

```sh
curl -O https://tokens.example.com/push.mjs
node push.mjs
```

It asks for the endpoint and token the first time. Add `--dry-run` to see what would be sent. To push every hour, add this to your crontab:

```
0 * * * * node ~/push.mjs
```

### On several machines

Push from every machine you use, with the same token. Each push replaces what that machine sent before for the same days, so pushing often is fine.

The app and the script share `~/.config/tokenware.json`, so you can switch between them. Keep that file: it holds the machine's id, and without it the next push counts as a new machine and your usage doubles. If that happens, ask for a `reset` (see [Members](#members)) and push again from each machine.

## What's public

Each member's name, and per day and model their requests, tokens and cost. The name is whatever their token was made for, so it can be an alias.

Machine ids are stored but never returned. Prompts and project names are never sent.

Every model is shown by its real name, including fine-tunes, local models and custom deployments, so don't push if one of those names is private. If the name is a file path, only the file name is kept.

## Host a server

Tokenware is a Cloudflare Worker with a D1 database. You need a Cloudflare account with a domain on it, [Node](https://nodejs.org) and [Bun](https://bun.sh). There are no dependencies to install.

1. Clone this repo and copy the example config:

   ```sh
   cp wrangler.example.jsonc wrangler.jsonc
   ```

2. Create the database:

   ```sh
   npx wrangler d1 create tokenware
   ```

3. In `wrangler.jsonc`, fill in the `database_id` it prints and the domain to use.

4. Deploy, now and after every update:

   ```sh
   bun run deploy
   ```

### Members

```sh
bun run member add <name>     # prints a push token, replacing any earlier one
bun run member revoke <name>  # stops their token working; their usage stays
bun run member reset <name>   # deletes their usage
```

Send each member their token and your server's address. These commands change the live database. Add `--local` for the development one.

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
{ "members": ["ada", "grace"] }
```

### `POST /api/usage`

What the app and `push.mjs` call. Needs `Authorization: Bearer <token>`.

```json
{ "device": "<a UUID that stays the same for this machine>", "days": [] }
```

`days` is the output of `npx toktrack daily --json --local-only`. Days that aren't in a push are left as they were.

## Develop

### Server

Copy the example config as above; the values in it are fine for development.

```sh
bun run dev                        # http://localhost:8787, with a local database
bun run member add <name> --local
TOKENWARE_URL=http://localhost:8787 TOKENWARE_TOKEN=<token> node public/push.mjs
bun run test
```

### Tray app

It's a [Rune](https://github.com/anomalyco/rune) app in `app/`. Install [Rust](https://rustup.rs), then in `app/`:

```sh
cargo run
cargo test
```

`cargo run --features snap -- --window Tokenware --scene pushed --snap panel.png` draws the panel to a file without opening it. The other scenes are in `src/panel.rs`.

To build the installers into `app/out/`, run `package.sh`. On Windows it needs Git Bash and [Inno Setup 6](https://jrsoftware.org/isinfo.php); if that isn't in `C:\Program Files (x86)`, point `ISCC` at its `ISCC.exe`. On macOS and Linux, first install Rune's CLI from the same `rev` as in `app/Cargo.toml`; on Linux, also point `APPIMAGETOOL` at [appimagetool](https://github.com/AppImage/appimagetool).

```sh
cargo install --locked --git https://github.com/anomalyco/rune --rev <rev> rune-cli
./package.sh
```

To release it, set the version in `app/Cargo.toml`, run `cargo check` to update the lockfile, commit, and push a matching tag:

```sh
git tag v0.1.0
git push origin v0.1.0
```

GitHub Actions builds it for every platform and drafts a release for you to publish.

## Files

- `src/worker.js`: the API
- `src/models.js`: turns toktrack's model keys into names
- `migrations/`: the database schema
- `member.js`: adds and removes members
- `public/`: the page, and `push.mjs`
- `app/`: the tray app

## License

[MIT](LICENSE). The font is [Jersey 10](https://github.com/scfried/soft-type-jersey), under the [SIL Open Font License](public/fonts/OFL.txt). The tray app includes Rune; see its [notices](app/THIRD_PARTY_NOTICES.txt).
