# Repository Guidelines

## Project Structure & Module Organization

`src/index.ts` is the host half: it declares `url` and `webhookRef` as `.volatile()` config fields, injects `webServer`, waits for `webserver/entry-url`, then resolves the webhook from `ctx.credentials` (falling back to the launch environment and `process.env` when no credential store is mounted) and posts the Token Provider’s login URL, using the configured `url` as an optional override once per process root. `src/client.tsx` is the browser half: it registers this bundle's page in the `plugins.bundle.config` slot keyed by the package name, stages `url` with `SettingsFormModel`, and writes the webhook through `remote.credentials.set` as a write-only `SettingsSecretField`. `src/shared.ts` holds the namespace, the package name, and the credential reference grammar both halves agree on. Neither half imports DSH packages at runtime; each declares the Cordis surface it uses locally. `build.ts` emits the host half as ESM and the browser half as CJS wrapped in the `window.__ModuleLoader__.load({ id, factory })` format, and rejects any client `require()` outside the shell-seeded modules. `lib/` is generated and ignored by git. `cordis.patch.yml` inserts the `discord-web-url` row, whose id doubles as the settings namespace.

## Build, Test, and Development Commands

Use Node.js 22.12.0 or newer and pnpm 10.34.6. Bun 1.4.2 is allowed only as the runtime for the upstream `quality-check` CLI.

- `pnpm install --frozen-lockfile` installs the locked dependencies.
- `pnpm run build` regenerates `lib/index.js` and `lib/client.js`.
- `pnpm run check:quality` runs Biome, the type checker, Knip, and the code, comment, document, and TSDoc checkers.
- `pnpm run test` rebuilds `lib/`, then runs Vitest. `tests/host.test.ts` posts to a local HTTP server standing in for the webhook; `tests/client.test.ts` loads `lib/client.js` with a stubbed loader, a fake `SettingsFormModel`, and fake `remote.credentials`.
- `npm pack --dry-run --ignore-scripts` verifies the publishable file set.

Before committing, run `pnpm run check:quality` and `pnpm run test`.

## Coding Style & Naming Conventions

Write strict TypeScript ESM following the shared Biome and TypeScript configurations. Write JSDoc in Japanese in the multi-line block form, and give every exported declaration a TSDoc comment. The client bundle exports exactly `apply` and `inject`.

## Release

Bump `version`, commit, and publish a GitHub Release for the matching tag. `.github/workflows/release.yml` publishes with npm trusted publishing.

## Commit & Pull Request Guidelines

Use short, imperative, sentence-case subjects and explain behavior or install effects in the body.
