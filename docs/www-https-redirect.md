# WWW HTTPS support — preparation, not activation

The canonical application remains `https://balywellness.com`. Its existing public
certificate was valid when checked; adding WWW does not fix or prove the cause
of a generic `Failed to fetch`, nor guarantee bypass of network filtering.

The DNS authority is Cloudflare (observed 6 December 2026). No WWW record existed
at either Google or Cloudflare public DNS during the check. Do not create a new
Google Cloud DNS zone or change nameservers for this task.

## DNS prerequisite in the existing Cloudflare zone

- Type: `CNAME`
- Name: `www`
- Target: `balywellness.com`
- Proxy: **DNS only** (grey cloud), consistent with direct origin TLS management
  in this deployment. This does not require changing the root domain's setting.
- TTL: Auto

Inspect any existing WWW record first; do not overwrite unrelated configuration.
Do not change root, mail, verification, other subdomains, nameservers or SSL mode.
If policy requires proxying WWW, separately validate edge/origin TLS and use
Full (strict), never Flexible or disabled verification.

## Server preparation

`deploy/Caddyfile` defines a separate `www.{$APP_DOMAIN}` HTTPS site with a fixed
308 redirect to `https://{$APP_DOMAIN}{uri}`. Path/query and method are preserved;
the destination does not reflect an untrusted Host header. Login and payment
traffic is not proxied under WWW. The original site's CSP/proxy and routes are
unchanged. No additional environment values, secrets or certificates are stored.

Caddy obtains and renews the WWW public certificate when DNS points to this
server and ports 80/443 are reachable. Existing persistent Caddy volumes remain
unchanged. Do not copy/read certificate keys or weaken TLS to make this work.

## Activation and acceptance

The normal feature → staging → MAIN approval flow still applies. A production
deployment additionally requires explicit approval of the approved `deploy-main`
operator command. This preparation does not authorize a deployment or DNS write
without access to the user's existing Cloudflare zone.

After DNS and approved deployment, verify both resolvers, trusted certificate and
hostname for WWW, redirects preserving a sample query, final canonical homepage
and `/healthz`. Do not send OTP, submit login credentials or initiate payment to
test the redirect. No wildcard or paid certificate is needed.

References: https://caddyserver.com/docs/automatic-https and
https://caddyserver.com/docs/caddyfile/directives/redir
