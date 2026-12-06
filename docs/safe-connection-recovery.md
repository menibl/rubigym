# Connection recovery and safe update prompts — staging preparation

This is mitigation/diagnostics, not proof of the cause of the two reported
`Failed to fetch` events. A valid origin TLS certificate, reinstall success and
healthy server do not identify the failed browser request retrospectively.
No production deployment, certificate/DNS changes, real SMS or payment tests.

## Behavior

- Existing release checks now run at startup/pageshow, visibility/online and
  every five minutes, with bounded timeout and single in-flight check. A changed
  same-origin entry script offers an update; it never reloads automatically.
- Service-worker activation claims clients and announces its release without
  navigating open windows. The announcement uses a new `BALY_RELEASE_AVAILABLE`
  message type so an old page's legacy `BALY_RELEASE_UPDATED` listener does not
  force a reload on activation. Notification-click navigation is unchanged.
- The existing club/auth and fenced payment fetch paths report transport
  failures in Hebrew and display a small external-CSS RTL recovery notice.
  HTTP 401/409/422/502 responses retain their normal application handling.
  Intentional caller aborts remain silent. The wrapper never replays a request.
  Transport error types remain compatible with existing read/verify-only payment
  approval retries; this patch does not remove or expand those retries.
- The explicit connection probe is one credential-free GET of the same-origin
  index page, not an OTP request, authenticated action or payment-status check.
  A successful probe says only that the site is reachable, not that login,
  provider authorization or a payment was successful.
- Explicit reload is blocked during tracked mutations, queued/in-flight saves,
  local edits/program conflicts, live edited input elements, a registration/chat
  workflow, modal dialog, visible checkout summary or existing pending-payment
  reference. No cache, cookie, storage,
  draft, subscription or payment reference is cleared. Login-only inputs are
  disposable for reload; registration/editor inputs are protected. Draft guards
  are conservative: close a finished editor before refreshing if still blocked.
- Diagnostics stay in memory/browser console and are visible on demand. They
  contain timestamp, fixed operation category, method, sanitized bundle filename,
  coarse browser family and online/error flags only. No URL/query, request body,
  phone, name, OTP, cookie, credentials, payment reference or raw exception.
  No diagnostic endpoint, telemetry upload or persistent diagnostic storage.

## Verification

`pnpm exec tsx --test src/data/connectionRecovery.test.ts src/components/ConnectionRecoveryNotice.test.tsx`

Tests cover no OTP/payment replay, HTTP errors, abort, pending writes/drafts and
checkout reference guards, deduplicated read-only probes, diagnostic redaction,
explicit update rendering and mobile/CSP styling constraints.

`node scripts/test-chat-original-runtime.mjs 55439 --isolated-postgres --strict-provider --production-client --production-chat --recovery-network --production-csp`

Repeat with `--individual`. Only fictional local SQL and fake-provider responses
are used. The test drops a create response AFTER the server committed a fictional
payment page: the failure creates no benefit, automatic retry or reload; probe
and update offer create no additional page. Explicit user continuation reuses
the server's original page. Completion and duplicate verification remain tested.
The existing concurrent-program and state-loading regressions also remain.

This first patch does not retroactively repair an already-running old bundle or
an old active worker before it receives the update. Browser/network filtering
and device-specific failures still need the new diagnostic evidence. Capturing
a new diagnostic is preferable to instructing users to reinstall/delete data.
An old open page also retains its own legacy periodic update-check behavior
until replaced; the new worker cannot rewrite JavaScript already running there.
