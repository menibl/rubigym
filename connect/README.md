# BALY Connect • sandbox only

Pages path: /rubigym/connect/ after staging deployment. Standalone Hebrew walkthrough
using the same pricing code, not a live AI connection. Try GROUP_ANNUAL + coaching
with DEMO10 (450 ILS x 12 and 315 ILS once). Return before confirming the second
step. Refresh intentionally resets the static demo. No accounts, external requests
or card inputs. The sample catalog is not the production club configuration.

For a local MCP client supporting stdio version 2025-06-18, install the repo's
locked dependencies, then configure command node, arguments --import, tsx,
connect/mcp.ts (three separate arguments), working directory the repo root.
Use Node 22. Load SKILL.md if the client supports skills. The client must run
on the same computer as the browser. Example: "Show annual group membership
and workout coaching with DEMO10". Confirm the quote, open the loopback link
yourself, simulate approval and ask the agent to check status. One fictional
account/order per process; quote and link expire after 15 minutes. Restart
the process for a new order. No real payment verification or entitlement.
A local agent can access localhost; the demo is not a security boundary.

Run pnpm exec tsx --test connect/demo.test.ts. Do not expose this demo over
the network. Real deployment needs delegated authentication, scoped authorization,
durable idempotency, independent human approval and verified provider reconciliation.

Individual or family sandbox: use services without a primary plan, or choose at
most one primary per member. For a family quote, call calculate_checkout with
{"members":[{"memberId":"demo","ids":["PERSONAL_TRAINING","DUO_TRAINING"],"quantities":{"PERSONAL_TRAINING":2,"DUO_TRAINING":1}},{"memberId":"partner","ids":["OPEN_GYM","NUTRITION_COACHING"]}],"code":"DEMO10","separate":false}.
Partner's Open Gym is a current-month paid fixture. Omit members not buying.
Only demo profiles are available; no personal data is required.

Calendar demo: one in-memory session per tab or MCP process. Purchases do not
grant access. Use get_calendar, preview_booking then confirm_booking. For DUO
pass the payer first. Use a booking's exact memberIds and slotId for MOVE
(with targetId) or CANCEL. Only demo profiles; no database or live notifications.
Reopening or refreshing clears all changes. No real coach synchronization.

Calendar discovery: choose participants first. get_calendar defaults to demo;
pass memberIds for another profile or a pair (payer first). Pass from with
the booked slot ID to list only safe moves. Only waitlistOnly entries are
waitlist attempts. Offers are optional demo quotes, not access grants.
