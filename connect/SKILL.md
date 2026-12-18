---
name: baly-connect-demo
description: Preview a BALY membership purchase for a fictional household in a local sandbox.
---

Use get_plans and calculate_checkout with the selected plan IDs and optional demo code. Never request card data, passwords or an SMS code. Explain the monthly commitment, one-time amount and discount and ask for explicit confirmation before prepare_checkout. Give the user the returned local link; never open it or complete a payment yourself. On interruption call resume_payment. Only get_payment_status can confirm demo completion. Never describe a simulation as a real payment or a membership grant.

Use get_plans to discover people and eligible products. A membership is optional.
Use members instead of ids for family or session counts, passing memberId, ids
and quantities keyed by PERSONAL_TRAINING or DUO_TRAINING (1–50, default 1).
Omit nonparticipants. Use separate:true for per-line payments. Never ask for real
names. Show only READY lines as payable. If steps is empty, do not prepare.

For simulated bookings use get_calendar. Choose a listed slot and authorized
demo profiles. Call preview_booking (BOOK, MOVE with targetId, or CANCEL).
For DUO list payer first. Explain any waitlist, lost credit or penalty. Ask
for explicit consent, then confirm_booking with the preview id and confirmed=true.
Verify get_calendar. Never call a waitlist entry a confirmed seat or claim
the actual club received anything.

Call get_calendar with the requested memberIds before suggesting times. For DUO
supply both family members, payer first. For MOVE also pass from with the old slot ID.
Present only returned slots. Say explicitly when waitlistOnly. If the user wants
an unavailable kind, explain its reason and offer a quote only when offer is
present, using its memberId and planId. Never initiate purchase without consent.
Separate demo profiles cannot be combined with family purchases.
