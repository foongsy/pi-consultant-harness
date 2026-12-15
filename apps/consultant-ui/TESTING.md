# Phase 1 start and test

How to start the local app and walk the Phase 1 workflows. Electron, Pi Durable, CRM sync, email or calendar ingestion, a multi-user backend, and pi-desktop coding panels are not part of this app.

## Start

From a fresh clone, at the repo root:

```bash
npm install
npm start --workspace @earendil-works/pi-consultant-ui
```

Node is `>=22.19.0`, the same range as the repo. The command serves `http://127.0.0.1:5180/` and opens a browser. The page loads a Pi session from this fork with `builtin:consultant`.

| Variable | Effect |
| --- | --- |
| `PORT` | Port. Default `5180`. |
| `CONSULTANT_UI_NO_OPEN=1` | Do not open a browser. |
| `CONSULTANT_WORKSPACE` | Directory for `clients/`, `opportunities/`, `proposals/`, and `exports/`. Default is the current directory. `npm start` runs in `apps/consultant-ui`, so that directory is the default workspace. |
| `PI_OFFLINE` | Default `1`. Skips refreshing the model catalog from the network. Provider calls still use a key when one is set. |

If `packages/ai/src/providers/data/` is missing, start hydrates the revision pinned in `nix/model-catalog.json`. Do not commit that catalog. It is gitignored.

## Model replies

The assistant pane streams from the session created with `createAgentSession()`. Client, opportunity, pipeline, and proposal actions do not call the model. They write workspace files through the harness.

The session's agent directory is `<workspace>/.consultant-ui/agent/`, not `~/.pi/agent`. A login saved for the Pi CLI is not picked up. That directory is gitignored when the workspace is `apps/consultant-ui`.

With no provider key in the environment and no `auth.json` in that agent directory, the session has no usable model. `GET /api/session` then includes `modelFallbackMessage`, and the pane shows it. The message starts with `No models available.` It points at `/login` and at `providers.md` and `models.md` under `packages/coding-agent/docs`. Sending a message does not stream a reply. The pane shows `No API key found for the selected model.` and the same hint. The other screens still save files.

To test streaming, export one provider key in the shell, then start the app again. Do not put the key in the repo, in a committed file, or in a chat. The variable names are listed in `packages/coding-agent/docs/providers.md`. For example:

```bash
export ANTHROPIC_API_KEY="..."
npm start --workspace @earendil-works/pi-consultant-ui
```

`OPENAI_API_KEY` and `GEMINI_API_KEY` are the same kind of setup. Restart after exporting the key. The pane then names the provider and model instead of `No models available.`

## Walk the workflows

Use a slug of lowercase letters, digits, and hyphens.

1. Clients. Create a client with at least one stakeholder (name and role). Log a discovery note with a title, an attendee, and an open action item. Generate the pre-meeting brief. The note on the page says the write went through the harness. The assistant context line becomes `client <slug> · opp -`. Saving a different client clears the opportunity from that line.
2. Opportunity. Create an opportunity for that client. Score the MEDDPICC elements you know and save. Partial and strong are not gaps. Open Pipeline and confirm the opportunity is listed.
3. Proposal. Draft from that client and opportunity. Run the review. Export Markdown and HTML. The export is under the workspace `exports/` directory unless the output directory is changed. Review notes stay out unless Include review notes is checked.
4. Assistant. The context line follows the client or opportunity you just saved. On the proposal screen it follows that screen's known client and opportunity. An opportunity also selects its linked client, so the line reads `client <client> · opp <opportunity>`. Ask a question. With a model configured, the reply grows in the pane as Pi streams it. Stop aborts the reply. Without a model, you get the message in [Model replies](#model-replies) and no streamed text.

Creating or opening a record is what selects it. Typing in an empty form does not.

## Known limitations

- `|` cannot appear in a stakeholder field or an action-item field. The harness uses it as a separator.
- An empty gap box does not clear gaps already stored on that MEDDPICC element.

## Checks

From the repo root:

```bash
npm test --workspace @earendil-works/pi-consultant-harness
npm test --workspace @earendil-works/pi-coding-agent -- test/consultant-harness.test.ts
npm test --workspace @earendil-works/pi-consultant-ui
```
