---
kind: proposal
id: helios-oms-proposal
title: Helios Grid outage management modernization
clientId: helios-grid
opportunityId: helios-oms
status: draft
version: "0.3"
preparedBy: Northline Advisory
updatedAt: 2026-03-02
---

# Helios Grid outage management modernization

Working draft for the March steering review. Not for Marcus Hale until the one-pager has been reviewed by Priya.

## Executive Summary

Helios Grid's outage desk still closes storms in a spreadsheet, and customer notifications trail the control room by 20 to 40 minutes. Northline Advisory proposes a nine-month modernization of the outage management workflow: an integration layer over the current Northstar install, a dispatcher console, and event-driven customer notification. The commercial envelope discussed with operations is 1.8 million USD, phased so the first storm season uses the new console while Northstar remains the system of record.

## Problem & Objectives

Last winter's storm added 1,100 hours of avoidable overtime because crew status was reconciled by hand. Notification templates fire for only two of six CIS event types, so customers call back into the contact center for updates the control room already has. The objective for the first release is to cut that notification lag under ten minutes for the covered event types and to give dispatch one console for crew status. A second objective, owned jointly with finance, is a SAIDI and overtime baseline Marcus can audit.

## Proposed Approach

Keep Northstar as the system of record through the next storm season. Put a thin integration service in front of CIS and ADMS, and build the dispatcher console on that service rather than on a direct Northstar rewrite. Customer notification becomes a subscriber of the same events. Clinical-style cutover does not fit a utility desk, so each event type moves only after Elena's inventory shows the API contract is real. Northstar's upgrade-in-place offer stays on the table as the comparison case, not as the default.

## Scope & Deliverables

In scope: the integration service, the dispatcher console, notification for the event types Elena marks as contracted, a SAIDI and overtime baseline pack, and operator training for the desk. Out of scope: replacing Northstar, AMI head-end changes, and the customer mobile app. Deliverables are the running console in Helios's environment, the integration inventory reconciled to production, the baseline pack, and a runbook for storm operations.

## Timeline

Nine months from a March start, in three releases. Release 1 (months 1 to 3) is the integration inventory, the baseline pack, and a console that reads crew status. Release 2 (months 4 to 6) adds notification for the contracted event types. Release 3 (months 7 to 9) is storm rehearsal and desk cutover. This timeline assumes CIS API access for the first two event types in week 2. Elena has already said the catalog does not support that assumption.

## Assumptions & Risks

We assume Priya remains the steering sponsor and that Marcus will review the one-pager before procurement is engaged. We assume spend at this level may require an RFP; that process is not confirmed. The material risk is paper process: if an RFP is required, the June close date moves. A second risk is integration access. Building the console against an incomplete API catalog will slip Release 1. A third risk is competitive: Northstar can frame an upgrade as the lower-risk path until we show the notification lag in their current product.

## Review & Red Team

The draft overstates how ready this is to leave operations. Marcus has not been in a working session, and nothing in the file shows he can sign above 1 million, so the economic buyer is only partial. Paper process is missing: procurement has not said whether 1.8 million forces an RFP, and the June date ignores that. The decision process is a single monthly meeting with no stage gates. The timeline's week-2 CIS access contradicts Elena's note that four event types are undocumented. Competition is thin; the draft names Northstar's upgrade offer and does not answer it. Do not send this version outside the pursuit team.

## Open questions

- Who besides Marcus can refuse the award?
- Which contract vehicle, if any, is already in place with Northline Advisory?
- Can notification for the two documented event types ship even if the other four wait?
