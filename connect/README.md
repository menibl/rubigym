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
