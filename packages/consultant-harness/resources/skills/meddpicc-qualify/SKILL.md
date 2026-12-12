---
name: meddpicc-qualify
description: Score a consulting opportunity with MEDDPICC, name the gaps, and draft one discovery question per gap. Use when qualifying a pursuit or updating metrics, economic buyer, decision criteria, decision process, paper process, pain, champion, or competition.
---

# Consulting MEDDPICC

MEDDPICC here qualifies a consulting pursuit, not a product sale.

| Element | Consulting reading |
| --- | --- |
| metrics | Outcomes the engagement will change, with a baseline the client will defend |
| economicBuyer | The person who can sign the statement of work, and the fee threshold that forces them in |
| decisionCriteria | What the approach must satisfy. Scope, operating model, integration, risk, timeline |
| decisionProcess | Stage gates, voters, and who can stop the pursuit |
| paperProcess | Procurement, security review, and the path from a verbal yes to a signed SOW |
| identifyPain | The operating cost of doing nothing, and who feels it |
| champion | Who will defend the work when we are not in the room, and whether they can reach the signer |
| competition | Incumbent, another firm, an internal team, or a decision to wait |

`partial` and `strong` are not gaps. `absent`, `unknown`, `missing`, and `weak` are.

## Do this

1. Read `opportunities/<slug>.md` and the linked client. The active opportunity is the default.
2. Report readiness the way `/opp qualify` does. Total score out of 40, percent, and `early`, `developing`, or `ready`. `ready` means no gaps and at least 80 percent. `developing` means at least 50 percent. Anything else is `early`. An explicit element score is kept. Otherwise strong is 5, partial is 3, weak is 1, and missing, unknown, or absent is 0.
3. For each gap, ask the one discovery question `/opp qualify` prints.
4. When the user supplies evidence, show the update command and let them run it.

```
/opp qualify <slug> --set <element>|<status>|<score>|<evidence> --gap <element>|<gap text>
```

`--set metrics|strong|4|Winter overtime was 1,100 hours` sets status, score, and evidence. Omit trailing fields to leave them. `--gap` replaces that element's gap list. The Markdown body and the other elements stay as they were.

5. Re-read the file after the command and confirm only those MEDDPICC fields changed.

## Do not

- Do not mark an element strong without evidence the client would recognize.
- Do not invent a signer, a metric, or a competitor.
- Do not overwrite the opportunity with `/opp new --force` to change one element.
