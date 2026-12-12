---
kind: client
id: helios-grid
name: Helios Grid
industry: Electric utilities
website: https://heliosgrid.example
accountContext: |
  Municipal utility serving 420,000 meters. The outage management system is a 14-year Northstar install. Dispatch still reconciles crew status in a spreadsheet during storms, and customer notifications lag the control room by 20 to 40 minutes.
stakeholders:
  - name: Priya Shah
    role: VP of Grid Operations
    influence: high
    stance: champion
    notes: Sponsors the replacement and will host the steering review. Wants a phased cutover, not a big-bang go-live.
    email: priya.shah@heliosgrid.example
  - name: Marcus Hale
    role: Chief Financial Officer
    influence: high
    stance: skeptic
    notes: Will not take a meeting until he sees a one-page case on SAIDI and storm overtime.
  - name: Elena Voss
    role: Enterprise Architect
    influence: medium
    stance: supporter
    notes: Owns the CIS and ADMS integration map. The API catalog is incomplete.
meetings:
  - id: 2026-02-18-discovery
    occurredAt: 2026-02-18T15:00:00Z
    title: Discovery call
    kind: call
    attendees:
      - Priya Shah
      - Elena Voss
    notes: |
      Walked the outage lifecycle from trouble call to crew close. Priya confirmed last winter's storm added 1,100 hours of avoidable overtime. Elena said the CIS customer-notification API is documented for only two of six event types.
    actionItems:
      - id: introduce-cfo
        text: Introduce Marcus Hale for a 30-minute benefits review
        owner: Priya Shah
        due: 2026-02-27
        status: open
      - id: cis-inventory
        text: Share the CIS and ADMS integration inventory
        owner: Elena Voss
        due: 2026-02-25
        status: open
      - id: metrics-one-pager
        text: Draft a one-pager on SAIDI and storm overtime
        owner: Northline Advisory
        due: 2026-02-21
        status: open
source:
  type: manual
  ref: seed:helios-grid
---

# Helios Grid

Relationship opened after a referral from the municipal IT council. Priya prefers working sessions over slide reviews.

## Working notes

Do not send Marcus a deck. He asked for a single page with the overtime math and the SAIDI baseline.
