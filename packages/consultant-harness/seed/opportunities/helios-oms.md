---
kind: opportunity
id: helios-oms
title: Outage management modernization
clientId: helios-grid
stage: proposal
estimatedValue: 1800000
currency: USD
targetClose: 2026-06-30
meddpicc:
  metrics:
    status: strong
    score: 4
    evidence: Winter storm overtime of 1,100 hours and a SAIDI baseline Priya will defend in the steering review.
  economicBuyer:
    status: partial
    score: 2
    evidence: Marcus Hale is the CFO and the likely signer. He has not taken a meeting.
    gaps:
      - CFO has not attended a working session
      - No confirmed signature authority above 1 million
  decisionCriteria:
    status: strong
    score: 4
    evidence: Phased cutover, CIS and ADMS integration, and a dispatcher console that replaces the storm spreadsheet.
  decisionProcess:
    status: weak
    score: 1
    evidence: A monthly steering meeting exists. Stages, voters, and the path from steering to award are not written down.
    gaps:
      - No documented stage gates
      - Unclear who can stop the pursuit besides the CFO
  paperProcess:
    status: missing
    score: 0
    evidence: Procurement has not been engaged.
    gaps:
      - Spend above 1 million may require an RFP
      - Contract vehicle and security review owner are unknown
  identifyPain:
    status: strong
    score: 5
    evidence: Customer notifications lag the control room by 20 to 40 minutes, and crew status is reconciled by hand during storms.
  champion:
    status: strong
    score: 4
    evidence: Priya Shah is sponsoring the steering review and assigned the CIS inventory action to Elena.
  competition:
    status: partial
    score: 2
    evidence: Incumbent Northstar is offering an in-place upgrade. A boutique, Arc and Line, took an introductory meeting.
    gaps:
      - No response yet to Northstar's upgrade-in-place offer
source:
  type: manual
  ref: seed:helios-oms
  syncedAt: 2026-02-18T15:30:00Z
---

# Outage management modernization

Proposal is in draft. The June close date assumes Marcus reviews the one-pager in March and procurement confirms whether an RFP is required.

## Qualification notes

Steering meets the first Tuesday. Elena flagged that the CIS API catalog covers two of six event types, so the week-2 integration assumption in the draft timeline is not safe.
