---
name: proposal-review
description: Red-team a consulting proposal against its client and opportunity. Use when checking section completeness, MEDDPICC gaps, stakeholder coverage, and open action items before the draft leaves the pursuit team.
---

# Proposal review

Review the proposal as a skeptical pursuit partner. The goal is a prioritized list the author can act on, not a rewrite.

## Do this

1. Read the proposal and the client and opportunity it links. The active opportunity selects the proposal when no slug is given.
2. Run `/proposal review` and use its findings as the checklist. It reports Critical, High, Medium, and Low.
3. Check the same four things the command checks:
   - All six sections are present and substantive: Executive Summary, Problem & Objectives, Proposed Approach, Scope & Deliverables, Timeline, Assumptions & Risks. Missing or empty is critical. A placeholder such as TBD or lorem ipsum is not substantive.
   - MEDDPICC gaps and deal risk. Missing or absent Economic buyer, Decision process, or Paper process is critical. Weak on those is high. Partial is still a deal risk when the signer, the path, or the contract is only partly known.
   - Stakeholders. A high-influence person, a champion, a skeptic, or a blocker who is not named in the six sections is a finding.
   - Open client action items and unmitigated risks. An open item, or a gap that Assumptions & Risks does not name, is a finding.
4. When the user wants the findings in the file, have them run:

```
/proposal review <slug> --write
```

`--write` replaces only `Review & Red Team`. The six sections and the frontmatter stay as they were.

5. Re-read the file after `--write` and confirm the other sections did not change.

## Do not

- Do not mark a gap closed because the prose sounds confident. Evidence has to be on the opportunity.
- Do not put red-team notes into a client export. `/proposal export` omits `Review & Red Team` unless `--include-review` is set.
- Do not invent stakeholders or actions that are not on the client record.
