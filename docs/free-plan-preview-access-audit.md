# Free Plan and 30-second Preview — Code Audit

Date: 2026-12-28  
Status: Audit/design only. No runtime code, database, billing, provider, or deployment changes.

## Owner-approved product policy

- Free allowance: 10 SAMBATH Credits per monthly cycle.
- Free playback: first 30 seconds of a user's own completed song.
- Free downloads: full MP3 download is not available.
- Full playback and full-file download require an eligible paid entitlement or an explicitly purchased Credit/download entitlement, according to the final owner-approved pricing rules.

The 10-Credit allowance is a product decision, not a production wallet grant. Do not seed or grant credits until a reviewed migration and monthly renewal mechanism are approved and tested.

## Verified current architecture

### Music generation and wallet

- `POST /api/v1/music/generate` requires authentication, an enabled provider, an owner-configured generation cost, and a valid idempotency key.
- The route checks the current global `credit_cost_rules` generation entry and starts the HeartMuLa lifecycle, which reserves credits through the existing wallet service.
- The existing wallet separates plan and purchased balances and exposes owner-scoped balances through `GET /api/v1/account/credits`.
- `GET /api/v1/account/credits/ledger` is read-only and user-scoped.
- The live `subscription_plans` table exists but currently contains no plan rows. No plan prices or allowances should be inferred or seeded.
- Existing `payment_transactions`, `payway_payment_credentials`, and `user_subscriptions` tables exist. Their presence does not mean checkout, recurring billing, merchant approval, or payment verification is ready.

### Audio access

- `GET /api/v1/music/jobs/:id/audio` requires authentication and verifies the audio asset is owned by the requesting user.
- It downloads the complete private Storage object into a Buffer and responds with `Content-Disposition: attachment`.
- This is a full-file download endpoint, not a streaming preview endpoint. It does not implement HTTP byte-range streaming or a 30-second playback cap.
- The current frontend player resolves the authenticated audio endpoint and creates a browser object URL from the response. A client-side timer or hiding the download button would not protect the full MP3.
- The saved-audio route must remain private. Do not expose public Storage URLs or long-lived signed URLs for Free preview playback.

## Security and implementation findings

1. **Do not enforce the 30-second rule in the browser only.** A Free user could inspect or replay a full audio URL if the backend still returns the entire file.
2. **Do not treat byte count as seconds.** MP3 bitrates, variable-bitrate frames, metadata tags, and encoding differences make a fixed byte cutoff inaccurate.
3. **Do not change the existing full-download route in place without regression coverage.** Paid access and existing owner playback/download flows must remain intact.
4. **Do not trust a client-supplied plan name, role, preview duration, or download flag.** Entitlements must be resolved server-side from authenticated user and verified subscription/wallet state.
5. **Do not grant 10 credits from frontend code.** Monthly allowance issuance needs an idempotent server-side ledger operation with a defined billing-cycle boundary, timezone, retry behavior, and duplicate-grant protection.
6. **Do not equate membership plan selection with payment.** Paid entitlement must be activated only after a verified provider transaction or an owner-authorized non-payment grant.
7. **Do not assume the current payment tables complete recurring subscriptions.** Payment provider callbacks, signature verification, transaction status re-check, idempotent settlement, refunds, cancellation, and recurring-consent requirements need a separate payment audit.

## Required design before implementation

### A. Monthly Free allowance

- Define the Free tier as an explicit server-side entitlement, separate from paid subscriptions.
- Grant 10 generation Credits once per monthly cycle using an idempotent database transaction and immutable ledger entry.
- Define whether unused Free Credits expire at the end of the cycle (recommended: yes) and whether they roll over (recommended: no).
- Prevent duplicate grants on repeated login, refresh, job polling, or concurrent requests.
- Preserve purchased Credit balances and existing legacy profile credits; do not silently transfer or overwrite them.
- Confirm the generation cost and provider cost before enabling Free generation for all accounts. The 10-Credit allowance is not automatically one song unless the configured generation price is 10 or less.

### B. Secure 30-second preview

- Add a distinct authenticated preview endpoint, separate from the existing full-file download endpoint.
- Verify song ownership and completed audio asset server-side.
- Determine the preview boundary from validated MP3 frame timing (including ID3 and variable-bitrate handling), or generate a dedicated 30-second preview asset in a controlled server-side media pipeline.
- Return only preview bytes; do not return a full-file URL, full-file redirect, or full-file signed URL to Free users.
- Use streaming/range semantics only after the exact boundary and entitlement checks are proven. A client-side `currentTime` stop is UX only, not security.
- Add tests for unauthenticated requests, cross-user access, incomplete jobs, invalid assets, malformed MP3, variable bitrate, range requests, and attempts to access the full endpoint as Free.

### C. Full playback and download entitlement

- Keep paid full playback and full download behind server-side entitlement checks.
- Keep Free users' full-file download blocked even if they know a task ID or call the endpoint directly.
- For users without access, return a stable machine-readable code such as `FULL_AUDIO_ENTITLEMENT_REQUIRED`; frontend should show Buy Credits / Upgrade Plan without pretending a purchase has occurred.
- Preserve Admin/support access only through explicit, audited authorization rules.

### D. Membership and checkout

- Build owner-configurable monthly, 3-month, 6-month, and 12-month plan catalog entries only after final prices, currency, included credits, renewal behavior, and cancellation policy are approved.
- Keep plan display separate from checkout state.
- Sandbox payment integration must verify signed callbacks and re-check transaction status server-side before granting any entitlement.
- Live payment must remain disabled until merchant credentials, provider approval, reconciliation, refunds, and end-to-end tests are complete.

## Recommended implementation sequence

1. Add an entitlement resolver and unit tests without changing production behavior.
2. Add an isolated secure preview service and endpoint with deterministic MP3 fixture tests.
3. Add a protected full-audio/download entitlement check while preserving paid/Admin behavior.
4. Add the Free monthly allowance migration and idempotent grant RPC only after schema review and test-project validation.
5. Add frontend Free badge, monthly allowance display, 30-second preview player state, and contextual Upgrade / Buy Credits actions.
6. Complete membership catalog and sandbox checkout as a separate payment workstream.
7. Run backend tests, frontend contract tests, browser tests, and Android debug build; then perform controlled non-production end-to-end tests.

## Explicitly out of scope

- Applying any Supabase migration or changing production data.
- Seeding subscription plans or granting credits.
- Changing credit prices or provider selection.
- Enabling ABA PayWay live checkout, recurring billing, or any other live payment.
- Adding or changing production secrets.
- Calling paid AI/music providers or generating paid songs.
- Merging or deploying this PR.

## Audit conclusion

The approved Free policy is feasible, but the current audio endpoint sends the complete MP3 as an attachment and is not safe to reuse as a 30-second preview. The implementation must add a separate server-enforced preview path and server-side entitlement checks before the feature can be enabled. The monthly 10-Credit grant also requires an idempotent backend/database mechanism; frontend-only counters are not safe.

This pull request records the verified current state and implementation gates only. It intentionally contains no executable application or SQL changes.
