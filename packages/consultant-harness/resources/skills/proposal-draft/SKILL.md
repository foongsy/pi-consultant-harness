---
name: proposal-draft
description: Draft or refresh a consulting proposal from the linked client and opportunity. Use when writing the six proposal sections from stakeholders, discovery logs, open actions, and MEDDPICC evidence.
---

# Proposal draft

Write a proposal the client could read, using only the records on disk.

## Do this

1. Read the active client and opportunity, or the slugs the user named. The opportunity's `clientId` is the client the proposal must use.
2. Read stakeholders, meeting logs, open action items, stage, value, target close, and every MEDDPICC element. Quote evidence. Do not invent a signer, a metric, a date, or a competitor.
3. Cover these six sections, in this order: Executive Summary, Problem & Objectives, Proposed Approach, Scope & Deliverables, Timeline, Assumptions & Risks.
4. Put gaps in Assumptions & Risks. `absent`, `unknown`, `missing`, and `weak` are gaps. `partial` and `strong` are not, but name residual partial evidence instead of treating it as settled.
5. For a file the user wants on disk, show the command and let them run it.

```
/proposal draft <slug> [--title <text>] [--client <slug>] [--opp <slug>] [--version <text>] [--prepared-by <text>] [--force]
```

Omit `<slug>` to use the only proposal already linked to the active opportunity, or to create `<opportunity>-proposal`. An existing file is left untouched unless `--force` is set. `--force` refreshes the six sections and leaves `Review & Red Team` and any other sections in place.

6. Re-read the file after the command. Confirm the six sections quote the records and that frontmatter still links the same client and opportunity unless the user asked to retarget it.

## Do not

- Do not overwrite `proposals/<slug>.md` by hand when `/proposal draft` can write it.
- Do not copy `Review & Red Team` into the client-facing draft. `/proposal review` owns that section.
- Do not fill a gap with a plausible fact. Name the gap and the discovery question `/opp qualify` would ask.
