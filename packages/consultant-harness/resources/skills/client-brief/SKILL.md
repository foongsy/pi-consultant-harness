---
name: client-brief
description: Prepare a pre-meeting dossier from a client profile, stakeholders, recent logs, open action items, and linked opportunities. Use before a client meeting or call.
---

# Client brief

Build a short dossier the consultant can read in a few minutes.

## Do this

1. Use `/client brief` for the active client, or `/client brief <slug>` when the user names one.
2. Read that client file and every `opportunities/*.md` whose `clientId` matches. Skip files that do not parse, and say so.
3. Organize the dossier in this order. Why we are meeting, stakeholders and their stance, open action items, recent meetings, linked opportunities with MEDDPICC readiness and gaps, and three questions to ask next.
4. Use only facts from the files. If a MEDDPICC element is absent, unknown, missing, or weak, say that and use the discovery question from `/opp qualify`. `partial` and `strong` are not gaps.
5. Name the record paths you used.

## Do not

- Do not rewrite client or opportunity files while briefing.
- Do not invent stakeholders, metrics, or a close date.
