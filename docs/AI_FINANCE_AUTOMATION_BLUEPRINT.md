# AI, Music Generation, Cost & GPU Automation Blueprint

Status: design baseline only. This document does not enable providers, change database state, configure billing, deploy services, or start GPU resources.

## Goals

1. Offer a capable, conversational AI assistant for songwriting and product guidance.
2. Keep music generation as a separate provider capability.
3. Measure actual per-job costs before setting customer credit prices or subscriptions.
4. Give the owner transparent controls and safe, bounded automation for compute resources.
5. Keep all production changes opt-in and auditable.

## Current verified baseline (2026-12-22)

- Backend main currently uses ACE-Step via `ACE_STEP_API_URL`; generation code has a fixed duration and sends `vocal_language: "unknown"`.
- Render backend currently has Supabase and ACE-Step configuration; no HeartMuLa or AI assistant provider environment variables were present in the audited service configuration.
- Supabase already has `generation_requests`, `credit_transactions`, `user_credit_wallets`, `user_subscriptions`, `subscription_plans`, `admin_financial_entries`, `ai_generation_usage`, and provider-task mapping structures from applied migrations. Confirm exact schema before adding columns or new tables.
- The migration for Community post media is separate and is not part of this work.
- The existing divergent HeartMuLa PR must not be merged wholesale. Rebuild only the required provider adapter on current main.
- The existing AI assistant PR uses `AI_ASSISTANT_API_URL`, `AI_ASSISTANT_API_KEY`, and `AI_ASSISTANT_MODEL`. Consolidate on one assistant route/configuration; do not create a duplicate `/api/v1/assistant`.

## 1. AI Assistant (LLM)

The assistant is not a music-generation GPU. It should use a hosted text model API behind the backend, with provider keys stored only in backend environment variables.

Initial capabilities:
- Khmer/English conversation and language-aware replies.
- Lyrics Guide and draft generation.
- Lyrics review: structure, singability, natural Khmer phrasing, rhyme and hook feedback.
- Hook improvement, vocal direction, Song Description and Song Blueprint.
- Explain generation history, credit usage, membership allowances and owner-approved cost reports.
- Later: finance/operations copilot that reads aggregated metrics and proposes actions, but cannot alter prices, balances, or infrastructure without owner approval.

Security:
- Authenticated user endpoint; owner-only finance/operations endpoints.
- Strict action allowlist, request-size limits, per-user rate limits, timeouts and safe error messages.
- Never expose provider keys, secrets, private user content or another user's records.
- Treat user lyrics and uploaded content as untrusted input, not system instructions.
- Record provider/model, token usage, latency, status and estimated/actual API cost where available.
- Keep model/provider configurable; no provider is enabled until the owner chooses and privately configures it.

## 2. Music generation provider

Keep a provider adapter boundary so the app can switch between hosted HeartMuLa API and self-hosted models without rewriting wallet or UI logic.

Provider adapter contract:
- `submitGeneration(request, idempotencyKey)`
- `getTask(providerTaskId)`
- `downloadResult(providerTaskId)`
- normalized states: submitted, queued, running, succeeded, failed, canceled, unknown
- normalized error codes and provider usage/cost metadata
- provider task ID, provider name, model, duration, language, timestamps and request correlation ID

HeartMuLa API path:
- Use the vendor's asynchronous task API and an idempotency key for every generation request.
- Poll task state, then securely download completed audio and store it in the user's private storage.
- Provider documentation currently states 10 provider credits per generation task; failed tasks are refunded by the provider. Reconfirm plan price, available credits and commercial terms in the owner's account before purchasing.
- Test Khmer pronunciation and musical quality with a fixed benchmark set before production selection. API integration does not prove Khmer quality.

Do not merge the old divergent HeartMuLa branch. Port only the adapter and tests onto current main after checking current schema and wallet RPC contracts.

## 3. Separate provider credits from SAMBATH credits

These are different accounting units:
- Provider credits: paid to the external music provider.
- SAMBATH credits: internal customer allowance/balance.

Do not equate them or expose provider credits as customer credits. Customer generation should reserve internal credits atomically, create an idempotent request, submit once, and then settle or release/refund based on a verified terminal provider outcome. Ambiguous timeouts must enter a reconciliation state; never charge twice or refund while a provider task may still be running.

## 4. Cost ledger and pricing calculator

Capture, per job:
- provider + model + provider task ID
- provider credits consumed/refunded and provider invoice price basis
- generation duration and billed compute seconds, if self-hosted
- text-model input/output tokens and model price version
- storage bytes and retention period
- egress/download bytes and applicable cost
- hosting/payment fees allocation
- failed jobs, refunds and retry overhead
- currency, FX rate source/time, and measurement confidence

Deterministic calculations (not AI guesses):
- provider cost/song = provider invoice amount ÷ provider credits acquired × provider credits consumed
- text AI cost = input tokens × input rate + output tokens × output rate
- GPU cost = billed worker seconds × GPU rate, plus attributable storage/network charges
- fully loaded cost/song = provider + text AI + GPU + storage + egress + payment fees + hosting allocation + failure reserve
- retail price = fully loaded cost ÷ (1 − target gross margin)
- required SAMBATH credits = round up(retail price ÷ owner-configured currency value per SAMBATH credit)

Report measured cost and estimated cost separately. Do not set customer prices until a meaningful sample of successful and failed jobs has been measured. Owner must approve any price/credit changes.

## 5. Membership periods and pricing

Support owner-configurable offers for:
- 1 day / 7 days
- 1 month
- 3 months / 6 months
- 12 months

Each plan needs currency, price, included generation credits, other allowances (only when those features are implemented), validity, renewal/cancel rules, overage policy, and a calculated gross-margin forecast at low/expected/high usage. Do not publish or activate sample prices. Do not promise unlimited generation unless a measured cost model supports it.

## 6. Owner Finance & Operations dashboard

Read-only first:
- revenue by period and currency
- successful/failed generations
- actual/estimated cost per song
- provider-credit balance and consumption
- SAMBATH credits issued, reserved, charged and refunded
- plan-level usage and gross margin
- GPU seconds, idle time, cold-start time and storage/egress
- anomalies, reconciliation backlog and alerts

AI may explain trends and recommend pricing or operational changes. The arithmetic and source data remain deterministic and traceable.

## 7. GPU automation: only if self-hosting is selected

RunPod is not required when using a hosted music API. If we later self-host ACE-Step/another model, prefer a serverless endpoint that scales to zero rather than an always-on Pod.

Safe initial policy:
- minimum active workers: 0
- maximum workers: owner-configured small cap (start at 1 for controlled testing)
- short idle timeout; bounded execution timeout
- queue-based scaling, health checks and concurrency limit
- daily and monthly spend caps, plus per-job maximum runtime
- stop accepting new jobs when budget cap, provider outage, or error threshold is reached
- alert at owner-configured spend thresholds (for example 50/75/90/100%)
- emergency stop disables new generation submissions; do not kill jobs without a safe cancellation/reconciliation path
- audit every automatic scale-up/down and owner override

Automation must not create or resume paid compute resources beyond an explicit budget. A kill switch and spend ceiling must be implemented and tested before enabling automatic scaling.

## 8. Rollout sequence

1. Read-only audit of current backend, Supabase schema/RPCs, provider-task table and Render configuration.
2. Align the generation request contract (language, duration, idempotency) and add provider adapter tests.
3. Add one assistant route/configuration and usage metering; keep provider disabled by default.
4. Add provider adapter in a separate branch/PR; do not deploy until tests and owner review pass.
5. Run controlled private test songs; compare Khmer pronunciation and quality against the approved benchmark.
6. Build the cost ledger and owner dashboard in read-only mode.
7. Collect real cost samples, then calculate break-even and plan prices.
8. Only after owner approval, configure paid provider plans/API keys and limited production tests.
9. If self-hosting is justified by measured economics, design RunPod serverless with hard caps and verify shutdown behavior before enabling.

## Non-negotiable safety gates

- No API keys or secrets in Git, frontend code, logs, or chat.
- No paid plan, GPU, domain, billing, migration, merge or production deployment without explicit owner approval.
- No autonomous price changes, credit grants, refunds, purchases or infrastructure changes.
- No assumption that AI text quality guarantees Khmer singing quality.
- Keep Owner Center separate from SAMBATH AI MUSIC.
