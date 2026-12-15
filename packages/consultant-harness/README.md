# Consultant harness

Preloaded Pi extension for a local consulting workspace: client records, MEDDPICC qualification, and proposals. The package is `@earendil-works/pi-consultant-harness`. Pi loads it as `builtin:consultant`. No `-e` flag is required.

Records are Markdown with YAML frontmatter under `clients/`, `opportunities/`, and `proposals/`.

## Fresh clone

From a checkout of this repo:

```bash
npm install
npm run build
```

`npm run build` compiles every workspace package, including this one, and writes the bundled CLI to `packages/coding-agent/dist/bundle/cli.js`.

Start Pi in the directory that should hold the workspace. The harness is already registered:

```bash
PI_OFFLINE=1 node packages/coding-agent/dist/bundle/cli.js --approve
```

`PI_OFFLINE=1` skips startup requests to `pi.dev`. `--approve` trusts the working directory for this process. Do not pass `-e`. The same binary in RPC mode is:

```bash
PI_OFFLINE=1 node packages/coding-agent/dist/bundle/cli.js --mode rpc --no-session --approve
```

`/consultant-status` reports that the harness is loaded. `get_commands` in RPC lists the slash commands, `skill:proposal-draft`, `skill:proposal-review`, and the prompt templates `/proposal-draft` and `/proposal-review`, along with the client, log, brief, and MEDDPICC skills.

## Seeded workspace

Run these in a fresh directory. Paths below are relative to that directory.

```text
/workspace init --seed
/context
/context client helios-grid
/context opp helios-oms
/context clear
/context client helios-grid
/context opp helios-oms
/client brief
/client brief helios-grid
/opp qualify
/opp qualify helios-oms
/pipeline
/proposal draft helios-oms-proposal
/proposal review helios-oms
/proposal export helios-oms-proposal --format both --out exports
```

`/workspace init --seed` creates `clients/`, `opportunities/`, and `proposals/` and copies the sample records. Each record is Markdown with YAML frontmatter. `/context` with no arguments prints the active slugs and the workspace counts. `/context clear` clears both slugs.

`/proposal draft helios-oms-proposal` refuses, because the seed file is already there. Refresh it with `--force` only when the six sections should be rewritten from the current client and opportunity. The seed's `Review & Red Team` section and any other heading stay in place.

`/proposal review helios-oms` reads the proposal linked to that opportunity and prints findings. It does not write. Add `--write` to store them:

```text
/proposal review helios-oms-proposal --write
```

`/proposal export` writes client-facing files. The default format is `md`. `--format both` writes Markdown and HTML. Review notes are omitted unless `--include-review` is set.

## CRM and MEDDPICC

These commands create a second pursuit next to the seed. `/client new --activate` and `/opp new --activate` become the active context, so later commands can omit the slug.

```text
/client new northwind --name "Northwind Transit" --industry Transit --website https://northwind.example --context "Regional rail operator" --stakeholder "Mina Cho|COO|high|champion|Owns the operating case" --activate
/client log --at 2026-05-04T15:00:00Z --title "Discovery call" --kind call --attendee "Mina Cho" --notes "Crew rostering & overtime still take a weekend after each timetable change." --action "Send the rostering baseline|Mina Cho|2026-05-11|open"
/client brief
/opp new roster --title "Crew rostering" --stage discovery --value 420000 --currency USD --close 2026-10-15 --activate
/opp qualify --set "identifyPain|strong|4|Rostering takes a weekend after each timetable change" --set "champion|partial|3|Mina Cho is the COO and is sponsoring the case"
/pipeline
/proposal draft northwind-roster --title "Northwind crew rostering"
/proposal review
/proposal review --write
/proposal export --format both --out exports
```

`/client log` and `/opp qualify` append structured fields. Free-text notes are not guessed. `/client-log` and `/meddpicc-qualify` (and `skill:client-log`, `skill:meddpicc-qualify`) turn unstructured notes into those commands.

`runClientCommand` is exported from the package entry. It takes the same argument string as `/client` and writes the record itself. Callers that are not the slash command, including the local consultant UI, use it so the file format stays in this package. The slash command behavior is unchanged.

`runOpportunityCommand` is exported the same way. It takes the same argument string as `/opp` and writes `opportunities/<slug>.md`. `runPipelineCommand` is the entry `/pipeline` uses. The local consultant UI calls both for the opportunity, MEDDPICC, and pipeline screens. Neither calls a model. Slash-command behavior is unchanged.

`/opp qualify` with no `--set` or `--gap` prints the score out of 40, the readiness (`early`, `developing`, or `ready`), and one discovery question per gap. `partial` and `strong` are not gaps.

`/pipeline` lists every opportunity with client, stage, value, readiness, gaps, and the next open action.

## Proposals

```text
/proposal draft [<slug>] [--title <text>] [--client <slug>] [--opp <slug>] [--version <text>] [--prepared-by <text>] [--force]
/proposal review [<slug>] [--client <slug>] [--opp <slug>] [--write]
/proposal export [<slug>] [--client <slug>] [--opp <slug>] [--format md|html|both] [--out <path>] [--include-review]
```

`/proposal` with no arguments prints that usage. Completions offer `draft`, `review`, and `export`, then proposal slugs, opportunity slugs, client slugs, and the flags.

Draft writes `proposals/<slug>.md` through the same serializer as the other records. The body has these level-2 sections:

1. Executive Summary
2. Problem & Objectives
3. Proposed Approach
4. Scope & Deliverables
5. Timeline
6. Assumptions & Risks

The prose is taken from the linked records: stakeholders, account context, meeting logs, open action items, stage, value, target close, and MEDDPICC evidence and gaps. Omit the slug to refresh the only proposal already linked to the active opportunity, or to create `<opportunity>-proposal` when none exists. An existing file is kept unless `--force` is set. `--force` replaces those six sections and leaves `Review & Red Team` and any other heading alone.

`/proposal review` checks the proposal against the linked client and opportunity:

- section completeness (missing, empty, or placeholder text such as `TBD`)
- MEDDPICC gaps and deal risk (Economic buyer, Decision criteria, Decision process, Paper process, Identify pain, Champion, Competition, Metrics)
- stakeholders who are not named in the six sections
- open action items, and gaps that Assumptions & Risks does not name

Findings are ordered Critical, High, Medium, Low. `--write` replaces only the `Review & Red Team` section.

`/proposal export` returns the paths it wrote.

- Markdown has no YAML frontmatter. `Review & Red Team` is omitted unless `--include-review` is set. Other sections, such as open questions, stay.
- HTML is one file: inline CSS, escaped text, print rules in `@media print`, and no stylesheet, font, script, or image request. A `--out` value with no extension, or an existing directory, receives `<slug>.md` and `<slug>.html`. The default directory is `exports/`. The command will not overwrite `proposals/<slug>.md`.

Unstructured draft or review notes are not written. Use `/proposal-draft` or `/proposal-review`, or the matching skills `skill:proposal-draft` and `skill:proposal-review`, then run the structured command.

## Layout

| Path | Role |
| --- | --- |
| `src/` | Commands, records, review, and export |
| `resources/skills/` | Skill directories Pi loads through `resources_discover` |
| `resources/prompts/` | Prompt templates (`/proposal-draft`, `/proposal-review`, and the CRM prompts) |
| `seed/` | Sample clients, opportunities, and one proposal |
| `scripts/embed-resources.mjs` | Regenerates `src/resources/embedded.ts` from `resources/` |
| `scripts/embed-seed.mjs` | Regenerates `src/seed/embedded.ts` from `seed/` |

After editing a skill, prompt, or seed file, regenerate the embedded copy from this package:

```bash
node scripts/embed-resources.mjs
node scripts/embed-seed.mjs
```

The package tests fail when the embedded copy drifts. Source checkouts and `tsc` output read `resources/` from disk. The bundled CLI does not sit next to that directory, so it writes the same bytes to a content-addressed cache and returns those paths.

## Upstream Pi sync

Keep harness work inside `packages/consultant-harness/` plus the root pointer `CONSULTANT_HARNESS.md`. Do not edit the root `README.md`, `package.json`, or `package-lock.json` for harness changes.

The core Pi footprint is the built-in registration in `packages/coding-agent/src/extensions/index.ts`. That file imports `createConsultantExtension` and appends `{ name: CONSULTANT_EXTENSION_NAME, factory: createConsultantExtension(), builtin: true }` to `builtInExtensions`. It is not replaceable, so a later command-name clash is reported instead of dropping the harness.

`@earendil-works/pi-*` packages in this repo share one version. Today that version is `1.10.0`, including `@earendil-works/pi-consultant-harness` in `packages/coding-agent/package.json`. When you sync `packages/coding-agent` and its siblings from [earendil-works/pi](https://github.com/earendil-works/pi), bump those workspace packages together. This harness package is private. It is not published on its own, and it does not call Gmail, Calendar, or Drive.

## Checks

From the repo root:

```bash
npm run check
npm run build
node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run --config packages/consultant-harness/vitest.config.ts packages/consultant-harness/test
node "$(git rev-parse --show-toplevel)/node_modules/vitest/dist/cli.js" --run --config packages/coding-agent/vitest.config.ts packages/coding-agent/test/consultant-harness.test.ts
```

Run the vitest commands from the repo root, or run the same CLI from each package directory with that package's `test/` path. `npm test` at the repo root also starts end-to-end suites and is not the harness check.
