# BALY Connect — directory drafts, not submitted

BLOCKED for public OpenAI submission: the current private 9-tool integration includes commerce. Before packaging, enforce a separate public OAuth client policy on the server for discovery AND execution: exclude purchase, plan changes and offers, including indirect links. Verify member-only scope and consent, update commerce fields only after verification. Do not use the private client for public listing. See OpenAI plugin guidelines section 5.1.

The private member downloads built by `node connect/member-packages.mjs` are NOT directory submissions. Do not submit them. They use the existing nine-tool resource and are separate from the proposed public listing. Do not change active grants.

## OpenAI and Claude
Listing draft, prompts and 5 positive / 3 negative cases: baly-connect/plugin.json. All host cases: NOT RUN. Use the same English description for Claude (remote MCP connector, sports/fitness use case). Use a separate synthetic reviewer family and sandbox checkout; never provide production accounts. Store access instructions in the portals only.

Private member endpoint: https://balywellness.com/agents/unified/mcp. Pages is UI only; the bundles and deep link target the live account. Use a dedicated synthetic account, never a real customer's account for review. Check exact callbacks via DCR, OAuth code + PKCE S256, baly.read and baly.book. Confirm automatic rotation after 15 minutes with a second read; grant lifetime is capped at 2160 hours (90 days), not renewed indefinitely. Check per-agent revoke on disposable accounts only. No private bindings.

## Claude remote connector draft
BALY Connect — Check your membership, view club training times and manage your own group and Open Gym bookings. Prepare membership and family purchase requests for final approval on the BALY website. Requires a BALY account. Never enter payment details in chat.

Declare linked family records available only to an authorized payer, possible waitlist, pass use and late-cancellation consequences. Test the five positive and three negative cases in plugin.json, plus a personal and family draft on a sandbox only: read_purchase_options, prepare_purchase with returned references and PERSONAL or FAMILY, verify the short-lived review link without approving or paying. All host cases NOT RUN. Confirm connector requirements, screenshots if applicable and review access at https://claude.com/docs/connectors/building/submission.md.

## Candidate review assets and gaps
Public OpenAI proposal: BALY Connect / Workout schedules and bookings / Other. Use the repository icon public/icons/baly-icon-512.png for listing and composer. Before packaging the restricted release, verify publisher, country targeting, commerce declaration and four HTTPS destinations (product, support, privacy, terms). Confirm policy coverage for retention, deletion, family access and data sharing. Include verified URLs and accessible recording in the public manifest. No reviewer credentials or private bindings in source. No live installation or service-side approval is implied by the isolated tests.

## Recording plan, not a video
Use the development integration in each host. Show synthetic consent without credentials. Ask the five prompts in order on the isolated calendar. Show the resulting booking, then ask for a stranger's bookings and show refusal. Review recording for private data; host for reviewers and verify playback.

## Outstanding
Verified publisher and countries, public product/support/privacy/terms pages covering family data, revocation and retention, branding check (public/icons/baly-icon-512.png), commerce eligibility, reviewer login, recording, host tests, scans and owner attestations. Inspect final ZIP and metadata before upload.
OpenAI: https://developers.openai.com/plugins/plugin-guidelines
Claude: https://claude.com/changelog/claude-directory-submission-portal
