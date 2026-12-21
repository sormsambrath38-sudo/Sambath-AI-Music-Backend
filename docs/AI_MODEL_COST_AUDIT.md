# SAMBATH AI MUSIC — AI Model Cost Audit

## Decision

Do not publish a fixed Credit price per song yet. The backend currently submits generation requests to ACE-Step 1.5 using the `acestep-v15-turbo` model, `inference_steps: 8`, `thinking: true`, and a requested audio duration of 120–600 seconds. These settings and the actual GPU deployment must be measured before deciding the customer price.

## What is known

- ACE-Step 1.5 is self-hosted in the current architecture; it is not billed per song by the model author in this backend. The primary variable infrastructure cost is the GPU Pod and its running time, plus storage, volume, network, and other provider charges.
- RunPod's public RTX 4090 page lists Secure Cloud on-demand pricing from USD 0.89/GPU-hour (page updated 2026-12-09). This is a reference price only. The actual account, region, cloud type, GPU availability, storage and billing records must be checked in the owner's RunPod console/invoice.
- ACE-Step's own benchmark guide recommends measuring total wall time and breaking it into LM planning, DiT diffusion, VAE decoding, and audio saving. Its published speed claims are not a substitute for testing this exact deployment and workload.

## HeartMuLa provider cost boundary

The optional HeartMuLa `heartmula-v1` provider is not part of the self-hosted ACE-Step GPU cost calculation. The current HeartMuLa API documentation lists 10 HeartMuLa credits per generation task. These are deducted from the connected HeartMuLa account, not the SAMBATH AI MUSIC credit wallet. Confirm the owner's current plan, available balance and actual provider billing terms before enabling the option for users. Failed HeartMuLa tasks are handled under the provider's refund policy. Do not convert those external credits into a SAMBATH retail price until the owner approves the commercial pricing model.

## Important distinction

`total_elapsed_seconds` collected by this backend measures the elapsed time from the backend request to the point where the user-facing job reaches a terminal status. It can include queueing, polling intervals, and audio storage. It is useful operational telemetry, but it is **not** exact GPU-active time and must not be converted directly into a billed GPU cost.

If a GPU Pod stays running while idle, its idle time is still part of the bill. In that case, use actual period charges allocated across successful generations, rather than charging only the generation wall time.

## Benchmark plan

1. Confirm the exact RunPod GPU type, Cloud type, region, Pod billing rate, volume/storage charges, and whether the Pod remains running while idle.
2. Keep model and settings fixed for the first test: ACE-Step 1.5 Turbo, 8 inference steps, thinking enabled. Record any actual model/LM configuration reported by the running container.
3. Run at least 3 warm runs for each representative requested duration (120, 180, 300, and 600 seconds), if supported by the actual deployment. Record failures and retries separately. Do not count warm-up as a normal customer generation.
4. For deeper profiling, use ACE-Step's `profile_inference.py` and `--mode benchmark` / `--mode profile` on the actual GPU. Save benchmark JSON/CSV and record GPU, model, LM backend, steps, thinking, and duration.
5. Export the matching RunPod usage/invoice for the same time window. Include GPU uptime, idle time, storage, volume, network, and any other charges.
6. Calculate:
   - **Dedicated Pod average infrastructure cost per successful song** = total attributable infrastructure charges for the period / successful songs in the same period.
   - **Per-run GPU estimate** = verified GPU-active seconds / 3600 × the actual hourly rate, only if reliable GPU-active time is available and the billing model supports this calculation.
   - Add storage, network, payment fees, taxes, support, and a safety margin before setting retail pricing.
7. Only after the measurements are reviewed should the owner approve Credit costs and plan allowances.

## Backend changes in this branch

- Adds private `ai_generation_usage_events` telemetry.
- Records provider, model, GPU label (optional `RUNPOD_GPU_TYPE` environment variable), requested duration, inference steps, thinking flag, request start, provider acceptance, terminal status, and observed elapsed time.
- Adds admin-only `GET /api/v1/admin/ai-usage?limit=100` for reviewing the recorded events.
- Telemetry failures are non-blocking and do not stop generation.
- Does **not** reserve, deduct, settle, refund, or price credits. Existing Credit RPCs remain protected for `service_role`; do not activate per-song charging until the audit and pricing approval are complete.

## Applying safely

1. Review and apply `supabase/migrations/20261220235900_ai_generation_usage_metering.sql` in Supabase SQL Editor.
2. Deploy the backend branch only after the migration is applied.
3. Set `RUNPOD_GPU_TYPE` in Render to the exact GPU name if known (informational only).
4. Run test generations and inspect `GET /api/v1/admin/ai-usage`.
5. Reconcile usage with the actual RunPod invoice before setting Credit prices.
