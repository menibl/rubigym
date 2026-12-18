# Personal read-only pilot (not the Pages demo)

Disabled unless BALY_CONNECT_PILOT is exactly read-once and BALY_CONNECT_TRAINEE_ID
is the single confirmed trainee ID in CLUB_ID. No wildcard, manager or family access.
Leave unset until explicit operator approval. Disable by removing the flag.
Single-process, temporary consent. No database schema, writes or new provider.

Local MCP client: Node 22, stdio, node connect/pilot.mjs from the checkout.
Use pair_account. The owner manually opens https://balywellness.com/?connect=pilot
while logged in and pastes only the code shown by their own local client.
Never approve a third-party pairing request. After owner approval, call
read_my_bookings once within two minutes. Revoke in the same panel or log out.
The proof stays in process memory. The selected agent receives the next 20
bookings including waitlist status and personal/duo balances. These results
may remain in agent history. No booking, cancellation, payments or SMS.

Offline checks: node --test server/connect-pilot.test.js
Uses an in-memory worker and synthetic sessions; does not call the site.
