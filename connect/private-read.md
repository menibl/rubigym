# Private BALY Connect acceptance gate

This is a separate process on the existing application server, not the tunnel or Pages
demo. Leave the old pilot disabled. Do not publish or reuse the No Auth plugin.
No extra VM, listening port or database. The child shares the app container (not a
security boundary), has a 64 MiB V8 old-space cap, no inherited deployment environment
and uses IPC for session checks and projected read-only results. Single app replica only.

1. Run `node --test server/connect-https.test.js server/connect-read.test.js server/connect-pilot.test.js`.
   The HTTPS test starts and closes a loopback-only TLS listener, pins an ephemeral test
   certificate to that client, simulates SMS in memory and never follows the ChatGPT redirect.
   It checks authorization and simultaneous code exchanges through the worker HTTP routes,
   not the public proxy, real ChatGPT client, interactive browser or a deployed database.
   Never enable the fixed test SMS code on an internet-facing host.
2. Run `node --test server/connect-supervisor.test.js` for crash, timeout and kill-switch tests.
   After approved promotion verify the current operator wrapper is installed and the
   read-only controls mount exists. For manager selection, after separate operator approval
   run `sudo /usr/local/sbin/gymflow-ops enable-managed-connect`. Each invocation begins
   a new generation **with no access**. In Club management > Trainees > BALY Connect,
   verify the name and username and confirm one account. Personal consent is still required.
   Replacement and disable discard the worker and grants. Emergency disable overrides the UI.
   The static Pages demo does not have a database or live controls.
   Alternatively, for legacy fixed mode only, a trusted operator must pin the verified internal
   trainee ID in the root-owned production.conf (BALY_CONNECT_TRAINEE_ID), never a name.
   The worker stays off until separate approval for `sudo /usr/local/sbin/gymflow-ops enable-connect`.
   Only https://balywellness.com is accepted. The first matching request starts the child.
   Emergency stop: `sudo /usr/local/sbin/gymflow-ops disable-connect`. No restart needed.
   The parent rechecks before delivering responses and polls once per second while active.
   Both commands persist; enabling again rotates the activation and clears old grants.
   Crash or eight-second timeout blocks this generation for the life of the parent.
   Confirm disabled via a 404 on the resource metadata URL, and check /healthz separately.
3. Without a token expect static initialize and tools/list, but a 401 challenge for every tools/call.
   Check /.well-known/oauth-protected-resource/mcp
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
7. Promotion is not activation. Review deployment and access controls before enabling the
   single-user pilot. Keep the plugin private. Disable after testing and verify old tokens fail.
   No broader rollout without real-client acceptance and a separate authorization review.
