# Private BALY Connect acceptance gate

This is a separate HTTPS endpoint, not the tunnel or the Pages demo. Leave the old pilot disabled.
The GitHub Pages staging site cannot run this server. Use a single isolated Node worker on an HTTPS
test host with a synthetic club, outbound providers disabled and no production database or cookies.
Do not publish the No Auth plugin or reuse its configuration.

1. Run `node --test server/connect-https.test.js server/connect-read.test.js server/connect-pilot.test.js`.
   The HTTPS test starts and closes a loopback-only TLS listener, pins an ephemeral test
   certificate to that client, simulates SMS in memory and never follows the ChatGPT redirect.
   It checks authorization and simultaneous code exchanges through the worker HTTP routes,
   not the public proxy, real ChatGPT client, interactive browser or a deployed database.
   Never enable the fixed test SMS code on an internet-facing host.
2. On the isolated worker only set BALY_MCP_MODE to private-read, BALY_MCP_ORIGIN to the
   exact HTTPS application origin (no trailing slash), CLUB_ID to the synthetic club and
   BALY_CONNECT_TRAINEE_ID to one verified synthetic trainee ID. Never use a display name.
   Missing configuration denies access. Do not enable this on a public shared test account.
3. Expect a 401 challenge on POST /mcp without a token. Check /.well-known/oauth-protected-resource/mcp
   and /.well-known/oauth-authorization-server. No dynamic client registration.
4. In a private ChatGPT developer draft use Server URL <origin>/mcp, OAuth, **predefined public**
   client baly-chatgpt-pilot, token authentication none, authorization code + S256 PKCE,
   scope baly.read, resource <origin>/mcp. This is NOT No Auth. The only callback allowed is
   https://chatgpt.com/connector_platform_oauth_redirect with issuer identification.
   If the client requires a secret, DCR, a different callback or omits resource, stop:
   do not loosen validation. Verify the client actually supports this configuration.
5. Sign in using the normal test UI and approve only a request you initiated. Verify only
   read_my_membership, read_my_bookings and read_club_schedule appear. Compare synthetic
   results; group and Open Gym slots are stored occurrences, NOT calculated availability.
   No other names, notes, titles or contact fields. Disable visitor access, restrict to the
   tester, require tool review and always ask. ChatGPT connections may be shared with Dot.
6. Repeat with a different trainee and a manager (must fail). Try cancellation. Visit
   /?connect=agent to disconnect, then verify rejection. Logout of the authorizing session
   must block access. One active connection; 15 minute token, no refresh, reconnect after
   restart. Limit: 60 authenticated requests per minute; independently rate limit public
   paths at the edge. Suppress sensitive request/response logging.
7. Do not promote until the private draft passes in the real client, deployment and access
   controls are reviewed, and the owner approves a separate production activation with the
   verified club and trainee ID. Removing the flag and restarting disables and clears grants.
