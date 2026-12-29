# KitchenWarden

KitchenWarden is a local-first kitchen inventory and meal-planning project.

- The web app: an Express server that serves server-rendered pages for sign-up,
  login, account management, groups, and the pantry. It uses an ORM over a local
  PostgreSQL database.
- The schema: the database schema definition. It is the contract for the app's
  data.
- Dev tooling: local-only scripts and docs.

Current state: web accounts (sign-up, login, sessions, and account editing) and
groups exist. Each user has a primary group, and users can create more groups and
share them with members. The pantry page (`/pantry`) stocks, consumes, edits, and
deletes food items per group. The recipe page (`/recipe`) is a stub that picks a
group and shows placeholder text. The command-line tool has been removed. Recipe
storage, meal planning, and nutrition features are planned but not implemented.
Do not assume APIs for them exist.

## Verification

Run commands from the repository root.

- Run npm and git commands bare, one command per shell call. Do not pipe them
  (`|`), redirect them (`>`, `2>&1`), or chain them with `;`. Do not add
  `grep`, `head`, `echo`, or `ls` around them. The shell allowlist denies those
  forms, and the denial does not say why. Read the output from the tool result.

- Start the server with `npm run start:dev` to run it.
- Type-check the codebase before finishing a change to it.
- Database reset and user reset are destructive. Do not run them without
  explicit approval. The reset code in `src/dev` has no npm script. Its routes (`/health`, `/reset`, and the dev copy of the scanner library at `/assets/vendor/quagga2/quagga.min.js`) are in `src/routes/dev.ts` and mount only when `DEV_TOOLS=true`, which `npm run start:dev` sets. The build copies the scanner library into `dist/`.

There is no lint or formatter. `npm test` runs the Node test runner (built-in
`node:test`, no added dependencies) over `tests/*.test.ts`. Tests must not touch
the dev database or the local environment file (`src/.env`); mock those modules.
Do not add other tooling without asking.

## Toolchain

Use the installed versions of the runtime, TypeScript, and the database tooling.
Assume they are correct. Do not downgrade, re-pin, or suggest an upgrade as part
of an unrelated change.

## Setup

- Install dependencies at the repository root.
- Copy `src/.env.example` to `src/.env`. That file is gitignored and holds local
  settings. `HOST`, `DATABASE_URL`, and `DOWNLOAD_SIGNING_KEY` (64 hex characters)
  are required. `PORT` (default 3000), `APP_ORIGIN`, and `TRUST_PROXY_HOPS`
  (default 0) are optional. `src/env.ts` loads the file, and the entry points
  import it first.
- Never set `DEV_TOOLS` in `src/.env` or in the Docker env file. `npm run start:dev`
  sets it.
- `PRODUCT_LOOKUP=true` turns on barcode lookups through Open Food Facts. It is off
  by default.
- Environment variables set in the shell take precedence over `src/.env`.
- Docker: run `npm run build`, then `docker build -t kitchenwarden .`. The image
  runs `dist/main.js`. Pass the settings at run time with
  `docker run --env-file src/.env`. Never bake `src/.env` into the image.

## Data and migrations

- Change the schema first; it is the contract for the app's data.
- Generate migrations from the schema, review the generated migration, then
  apply it.
- A new NOT NULL column with no default fails on a table that already has rows.
  Say so before running such a migration against a populated dev database.
- Never hand-edit generated migrations, their snapshots or metadata, or build
  output.
- Row IDs are UUIDs with a database default (`defaultRandom()`). Use the built-in
  `node:crypto` for any ID or token made in app code, as `src/lib/auth` does.

## Conventions

- TypeScript is strict. Match the style of the file you are editing.
- Code follows ES module conventions: relative imports include the `.js`
  extension.
- Calendar dates, such as `food_items.expires_at`, use the Postgres `date` type. The
  ORM reads and writes them as ISO `YYYY-MM-DD` text. Timestamps use the Postgres
  `timestamp` type with `defaultNow()`, and `updated_at` is set by `$onUpdate`.
- Error messages should be user-readable.
- Views are render functions in `src/views/<area>.ts`. Routes are factories in
  `src/routes/<area>.ts`, mounted only from `src/app.ts`. Views never read the
  request, the database, or cookies.
- Routes call services in `src/lib/services/<area>.ts`, and services call the
  query functions in `src/lib/db/queries/`. Routes do not query the database
  directly.

## Boundaries

- Do not read dependency folders, build output, data folders, the local
  environment file, or other environment files without a specific reason. Ask
  before reading environment files. Read the lockfile only when diagnosing a
  dependency change.
- Do not edit agent definitions, generated migrations, lockfiles, local config or
  data files, or binary assets unless the task requires it.
- No network calls, telemetry, analytics, or remote assets, except one opt-in
  exception: when `PRODUCT_LOOKUP=true`, the server may call Open Food Facts to look
  up a barcode. Browsers never contact remote hosts. The server stays localhost-only
  (`src/main.ts`, started by `npm run start:dev` or `npm run start:build`). Local-first
  is a product constraint, not an implementation detail, so this exception needs
  review before it is widened.
- Do not run database reset or user reset without explicit approval. Do not leave
  dev servers running.
- Keep environments isolated. Do not change database names without discussing
  the migration impact.
- Treat session and account handling (`src/lib/auth`, `src/routes/auth.ts`,
  `src/routes/account.ts`, and the password and rate-limit checks in
  `src/lib/services/accountServices.ts` and `src/lib/services/groupServices.ts`,
  and the product lookup in `src/lib/services/productServices.ts`) as
  security-sensitive. Ask before changing their behavior.

## Working style

- Locate first with search tools, then read only the matching ranges. Batch
  independent searches and reads in one step. Do not read whole directories to
  "get context".
- Keep changes minimal and consistent. Do not refactor adjacent code.
- Verify with the narrowest check: the type-check for code changes.
- If the schema changes, generate migrations and call out the impact on the
  running app.
- Report the files changed, the commands run with their results, and any
  follow-up. Be concise; do not restate full files or diffs.
- If approaches differ materially, recommend one and ask once. Otherwise
  proceed.
