# SAMBATH AI MUSIC — System Boundaries and Quality Gates

## Purpose
This document defines responsibility boundaries. It is an engineering plan and audit baseline, not a claim that every capability is implemented or production-ready.

## System boundaries

| Domain | Owns | Must not own |
|---|---|---|
| Authentication and Account | Supabase Auth session, profile, password and account settings | Music generation, credit ledger calculations |
| Create Studio | User inputs, creation mode, draft state, validation and consent | Provider credentials, direct database writes for credits |
| AI Companion | Conversation and guided assistance requests | Persisting a generated song without user confirmation |
| Song Blueprint | Story-to-song structure, creative brief and approved lyric draft | Starting generation without explicit user action |
| Song Doctor | Quality analysis report for lyrics/audio and improvement suggestions | Silently changing original lyrics or audio |
| Music Generation Engine | Validate request, call configured provider, track job state and failures | Exposing provider secrets to the browser |
| Music Library | List only authenticated user's jobs and saved assets | Cross-user data access or public exposure of private audio |
| Player and Queue | Playback state, queue, transport controls and media session | Owning song records or credit transactions |
| Community | Posts, comments, reactions and reports with ownership checks | Reading private library assets without explicit sharing |
| Credits and Billing | Server-authoritative balance, ledger, reservations, refunds and payment verification | Client-side credit deductions or trusting client payment status |
| Owner/Admin | MFA-protected operational and financial administration | Bypassing audit logs or user-level authorization |

## Current implementation observations from source review

- The frontend is still largely a single index.html application. Feature sections exist, but this is not yet a cleanly separated module architecture.
- The backend is currently concentrated in server.js; routes and shared middleware need extraction into independently testable modules.
- Supabase Auth is used by the frontend and backend. Backend requireAuth validates the bearer token and looks up the user's profiles row before serving protected routes.
- The Music Library API filters music_jobs and music_assets by the authenticated user's ID. This ownership boundary must remain mandatory for every song, artwork, download, favorite and metadata endpoint.
- The AI assistant API supports a bounded action list and returns service-unavailable when provider settings are missing. A UI button alone does not prove the AI action works.
- Song Doctor currently has local browser-side lyric heuristics. It must not be marketed as full AI/audio quality diagnosis until server-side AI analysis and actual audio analysis are connected and tested.
- Community routes require authentication. Community schema migrations still need to be applied in the correct Supabase project before those routes can work against production data.
- Account media upload and Community schema changes have migration dependencies. A committed migration is not an applied migration.
- The membership plan UI is not a payment processor. Payment must remain disabled until verified provider credentials, signed callbacks, idempotency, reconciliation and refund handling are implemented and tested.
- Live Supabase table contents, policies, buckets, Auth settings and production secrets cannot be verified until the Supabase project connection is established.

## Required quality gates

1. Static checks: JavaScript syntax, frontend validation, dependency audit and build.
2. Auth checks: new session, restored session, expired token, sign-out, missing profile row and two-user isolation.
3. Library checks: list, refresh, completed/processing/failed jobs, missing audio asset, expired signed URL and playback failure.
4. Generation checks: provider unavailable, invalid input, rights consent, duplicate submission, timeout, provider failure, saved audio verification and credit refund.
5. AI checks: every assistant action tested separately with Khmer and non-Khmer inputs; structured output validation; safe fallback when provider is unavailable.
6. Storage checks: object ownership, private audio access, file type and size validation, upload failure and orphan cleanup.
7. Community checks: public/private visibility, post ownership, comment ownership, duplicate likes, report submission and abuse limits.
8. Billing checks: server-side balance reservation, exactly-once charge, verified payment callback, idempotency, refund and ledger reconciliation.
9. Security checks: RLS policies, secret isolation, rate limits, MFA for admin actions, audit logs and cross-account access tests.
10. Real-device checks: Android Chrome and installed PWA playback, background audio, media controls, mobile keyboard and network interruptions.

## Safe rollout sequence

1. Inspect Supabase schema, RLS policies, Auth settings, Storage buckets and migration history in the intended project.
2. Compare live schema with committed migrations; prepare additive, reversible migrations and test on a development branch/project first.
3. Fix authentication and My Songs ownership/session behavior.
4. Stabilize generation job lifecycle, MP3 persistence, playback and failure/refund handling.
5. Separate AI Companion, Song Blueprint and Song Doctor contracts and test each action independently.
6. Complete Account, Community, credits and payment workflows with security tests.
7. Run CI and real-device acceptance tests.
8. Approve production migration and deployment only as separate actions.

## Non-negotiable rules

- Never expose Supabase service-role keys or AI provider keys in frontend code.
- Never trust a user ID supplied by the browser; derive it from the verified token.
- Never let the browser directly deduct credits.
- Never overwrite original generated audio when editing metadata or creating a share copy.
- Never report a feature as complete solely because its UI or route exists.
- Never apply a production migration, deploy, or activate a paid provider without required explicit approval.
