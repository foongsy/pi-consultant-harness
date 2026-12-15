# Consultant UI

Local web app for the consultant harness. This is the Phase 1 shell: a React + Vite page, shadcn/ui, and a Node host. The host imports the Pi SDK from this fork and creates a session with the consultant layer loaded.

The client screen creates a client and stakeholders, appends a discovery note with action items, and generates a pre-meeting brief. Those writes call `runClientCommand` in `@earendil-works/pi-consultant-harness`. They are not sent through the Pi session or a model.

The opportunity screen creates an opportunity linked to a client and updates consulting MEDDPICC fields (the eight elements, scores, evidence, and gaps). The pipeline screen lists every opportunity. Those calls use `runOpportunityCommand` and `runPipelineCommand`. They are not sent through the Pi session or a model.

The proposal screen drafts a proposal from the selected client and opportunity, reviews it, and exports Markdown and HTML. Draft calls `buildProposalDocument`, review calls `reviewProposal`, and export calls `writeProposalExport`. An existing proposal is kept unless Replace the six sections is checked. Findings are written only by Write findings into the proposal. Export leaves out frontmatter and review notes unless Include review notes is checked. The HTML export is one file, with escaped text and an inline stylesheet. These calls are not sent through the Pi session or a model.

The assistant pane uses [assistant-ui](https://www.assistant-ui.com/) and streams replies from the same in-memory Pi session. Choosing a client or opportunity runs `/context` on that session, so the next reply sees that record. Those context commands do not call a model. Electron is later work.

Henry's start-and-test notes are in [TESTING.md](TESTING.md).

## Start

From a fresh clone, at the repo root:

```bash
npm install
npm start --workspace @earendil-works/pi-consultant-ui
```

The command starts the host on `http://127.0.0.1:5180/` and opens that URL in a browser. The host creates an in-memory Pi session from `@earendil-works/pi-coding-agent` in this repo and loads `builtin:consultant`. `GET /api/session` reports the resolved SDK path, the consultant commands, and, when no model can be selected, `modelFallbackMessage`. `POST /api/assistant/context` sets the active client and opportunity. `POST /api/assistant` streams the reply as server-sent events.

`POST /api/clients` writes `clients/<slug>.md`. `POST /api/clients/<slug>/log` appends a meeting. `POST /api/clients/<slug>/brief` returns the pre-meeting brief and the file text. `GET /api/clients` lists client slugs. `POST /api/opportunities` writes `opportunities/<slug>.md`. `POST /api/opportunities/<slug>/qualify` updates MEDDPICC fields and returns scores, gaps, and readiness. `GET /api/pipeline` returns the pipeline command text. `GET /api/proposals` lists proposals and opportunities. `POST /api/proposals` writes `proposals/<slug>.md` from the selected client and opportunity. `POST /api/proposals/<slug>/review` returns findings and, when `write` is true, stores them in Review & Red Team. `POST /api/proposals/<slug>/export` writes Markdown, HTML, or both. Omitted export format is Markdown. Review notes stay out of the export unless `includeReview` is true. The response fields are `through: "harness"` and `modelCalled: false`.

The fork SDK reads the generated model catalog at `packages/ai/src/providers/data/`, which is gitignored. When that catalog is missing, the start command hydrates the revision pinned in `nix/model-catalog.json`. That is the catalog this checkout typechecks against. `npm run hydrate:model-data` fetches live provider lists instead, and those lists can move model ids the tests still name.

| Variable | Effect |
| --- | --- |
| `PORT` | Port. Default `5180`. |
| `CONSULTANT_UI_NO_OPEN=1` | Skip opening a browser. |
| `CONSULTANT_WORKSPACE` | Session working directory. Default is the current directory (the app directory when started with the command above). |

## Build and test

```bash
npm run build --workspace @earendil-works/pi-consultant-ui
npm test --workspace @earendil-works/pi-consultant-ui
```

`build` typechecks the shell, the host, and the Vite config, then writes the static shell to `dist/`. The host typecheck reads the built declarations of `@earendil-works/pi-coding-agent`, so run `npm run build` at the repo root before building this app. `npm start` does not need that build: it loads the fork SDK from source.
