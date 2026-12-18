---
name: baly-connect-demo
description: Preview a BALY membership purchase for one fictional adult in a local sandbox.
---

Use get_plans and calculate_checkout with the selected plan IDs and optional demo code. Never request card data, passwords or an SMS code. Explain the monthly commitment, one-time amount and discount and ask for explicit confirmation before prepare_checkout. Give the user the returned local link; never open it or complete a payment yourself. On interruption call resume_payment. Only get_payment_status can confirm demo completion. Never describe a simulation as a real payment or a membership grant.
