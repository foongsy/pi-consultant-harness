---
kind: client
id: lumen-health
name: Lumen Health
industry: Healthcare
website: https://lumenhealth.example
accountContext: |
  Six-hospital network on the west coast. Clinical operations wants a governed data platform for length of stay and throughput. Analytics today is a mix of warehouse extracts and departmental spreadsheets. No enterprise clinical model exists yet.
stakeholders:
  - name: David Okonkwo
    role: Chief Medical Information Officer
    influence: high
    stance: supporter
    notes: Supports the platform if a clinical safety review is part of the first release.
  - name: Ruth Keller
    role: Chief Information Security Officer
    influence: high
    stance: neutral
    notes: Has not signed off. Data residency and the BAA are open questions.
  - name: Jonah Patel
    role: Director of Analytics
    influence: medium
    stance: champion
    notes: Day-to-day sponsor. Enthusiastic, and not the economic buyer.
meetings:
  - id: 2026-03-04-workshop
    occurredAt: 2026-03-04
    title: Discovery workshop
    kind: meeting
    attendees:
      - Jonah Patel
      - David Okonkwo
      - Ruth Keller
    notes: |
      Half-day workshop on current LOS reporting. Jonah's team spends the first week of each month reconciling facility extracts by hand. David wants any model that touches clinical decisions reviewed by the quality committee. Ruth stopped the Azure landing-zone discussion until the BAA and region pin are written down.
    actionItems:
      - id: los-extract
        text: Pull 12 months of length of stay by facility
        owner: Jonah Patel
        due: 2026-03-18
        status: open
      - id: security-questionnaire
        text: Send the security questionnaire and BAA template
        owner: Ruth Keller
        due: 2026-03-11
        status: open
      - id: governance-dates
        text: Confirm clinical governance forum dates
        owner: David Okonkwo
        due: 2026-03-13
        status: open
---

# Lumen Health

First conversation came from a conference follow-up. The buying group is not formed yet.

## Working notes

Treat residency and the BAA as a gate. Do not draft a statement of work until Ruth has a questionnaire in hand.
