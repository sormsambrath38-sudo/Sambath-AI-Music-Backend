# Music Provider Strategy — SAMBATH AI MUSIC

## Goal
Use a provider-neutral generation architecture so SAMBATH can compare models on actual Khmer vocal quality, pronunciation, emotional delivery, reliability, rights and total cost.

## Suno status (checked 22 Dec 2026)
- Suno's official Platform portal describes a REST API for original songs, covers and mashups, but currently requires sign-in to manage an API account.
- Public reporting says Suno began exploring a curated developer-partner API program. Public self-serve access, complete public technical docs and pricing were not established in the sources reviewed.
- Suno is a high-priority candidate, but SAMBATH must not assume API access or invent endpoints, payloads, callbacks, or billing semantics.
- Do not use unofficial wrappers, browser automation, session cookies, scraping, or shared Suno credentials. Suno's Terms restrict obtaining content through means not intentionally provided and prohibit robots/scraping.
- Next gate: owner obtains official Suno API partner access, then we inspect authenticated docs, usage limits, pricing, commercial rights, user-data terms, audio retrieval and failure/refund rules before implementing.

## Provider adapter contract (target)
Each approved provider adapter should expose:
- validateRequest(input): validate title, lyrics, language, style, duration and user permissions.
- submitGeneration(input, idempotencyKey): return provider task ID and accepted timestamp.
- getGenerationStatus(providerTaskId): normalize queued/processing/completed/failed.
- getAudio(providerTaskId): return verified audio stream plus content type/length.
- getUsage(providerTaskId): return documented usage/cost fields only; unknown values remain null.
- cancelGeneration(providerTaskId): only if provider officially supports it.

## Model selection and Khmer evaluation
- Provider priority selected by the owner: Suno first, HeartMuLa second.
- ACE-Step is disabled for the product and must not be used as a fallback, even if legacy infrastructure is configured.
- Suno remains unavailable until official partner access, authenticated API documentation, rights and pricing are verified.
- HeartMuLa remains unavailable until its official API/hosting contract, paid-access implications and owner approval are verified.
- Never silently fall back to a different provider when the selected provider is unavailable.
- Evaluate the same owner-approved Khmer test set across providers: consonants/vowels, natural Khmer prosody, lyric fidelity, emotional arc, vocal stability, duration, repeatability and audio quality.
- Human listening review is mandatory. Prompt compliance is not proof of Khmer singing quality.
- Separate provider cost from user credits and subscription revenue. Never estimate provider charges without a documented rate.

## Release gates
1. Confirm provider access, API documentation and contractual rights.
2. Implement adapter with secrets on backend only.
3. Add idempotent task mapping, timeouts, retry policy and safe failure/refund handling.
4. Test generated audio and verify actual file format before storage/MP3 metadata processing.
5. Run load/security tests and Android end-to-end checks.
6. Obtain explicit owner approval before production configuration, paid usage, migrations, merge or deployment.
