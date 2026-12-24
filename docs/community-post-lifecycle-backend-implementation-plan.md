# Community Post Lifecycle — Backend Implementation Plan

**Status:** Planning draft for owner review. This document is not implementation authorization.
**Scope:** Recently Deleted (30 days), restore, media retention, and safe permanent purge.
**Retention choice:** 30 days from `community_posts.deleted_at` in UTC.
**Current branch:** `docs/community-post-lifecycle-design-30-day-restore-2026-12-24`

## 1. Verified current baseline

- `public.community_posts.deleted_at` already exists and is nullable.
- `public.community_comments.deleted_at` already exists and is nullable.
- Current `DELETE /api/v1/community/posts/:postId` owner-filters the row, sets `deleted_at`, then immediately attempts to remove its media object. This must be changed for 30-day media recovery.
- No Recently Deleted list, restore endpoint, or purge worker was found in the inspected `server.js`.
- Community media is stored in the private `music-audio` bucket, with metadata in `community_posts`; normal feed responses create signed URLs with a 3600-second lifetime.
- Feed and creator profile have inconsistent block-direction checks.
- Hard-delete foreign-key dependencies include comments, likes and reports; report retention must be resolved before any destructive purge.
- Existing active-feed and active-owner indexes exist. A dedicated deleted-owner index is a performance option only after query-plan validation.
- Supabase community tables are backend-mediated in the inspected grants/policies baseline. Continue explicit server-side owner checks; do not expose the secret key.

## 2. Proposed implementation phases

### Phase A — Freeze requirements and define contracts

Before code:
1. Confirm the exact expiry rule. Recommended: restore is allowed while `deleted_at > database_now() - interval '30 days'`; at the exact cutoff it is expired. Use database time, not the phone clock.
2. Confirm restore behavior for missing media: recommended to restore the text/post record but return a clear media-recovery warning, rather than falsely claim media was restored.
3. Decide treatment of comments/replies and likes during deletion and restore. Proposed default: retain rows during the 30-day window, hide them with the deleted post, and make them available again after restore.
4. Decide report retention. Recommended: preserve moderation reports independently of post hard deletion, e.g. retain a minimal immutable moderation record/tombstone and detach sensitive content references according to policy. Do not rely on cascading deletion until approved.
5. Confirm a two-way block policy and apply it consistently across feed, creator profile, direct post, comments, likes, and signed media.
6. Confirm the user-facing wording and whether expired entries disappear immediately or show an expired state.

Deliverable: approved API contracts and state-transition matrix.

### Phase B — Backend state-transition design

Implement as a separate, reviewable change after approval:
- Delete: atomic owner-scoped transition from active to deleted; set `deleted_at` once; do not remove Storage media.
- Recently Deleted: authenticated, paginated, owner-scoped list; only the caller's deleted posts within the 30-day window; do not expose internal bucket/path values.
- Restore: authenticated owner-only transition from deleted to active, conditional on the approved expiry rule. Use an atomic database-side update/transaction or row lock so restore cannot race with purge.
- Restore response: preserve visibility, body, song link and counters; return media state and a freshly generated short-lived signed URL only after authorization and Storage object existence checks.
- Purge: no public endpoint. Use a server-only maintenance worker with a narrowly scoped operation, bounded batches, safe logs, retries, and idempotency.
- Purge eligibility: only rows still deleted and beyond the approved UTC cutoff. Recheck state immediately before Storage removal and final row deletion.
- Failure handling: do not erase the only media path/reference before successful object deletion; record safe retry state or leave the row for retry.
- Never accept client-supplied `user_id`, `deleted_at`, `media_bucket`, `media_path`, purge flags, or owner identity as trusted fields.

### Phase C — Storage lifecycle

1. Keep `music-audio` private.
2. On soft-delete, retain object and metadata.
3. On restore, verify the object exists and issue a new signed URL; never reuse an expired URL.
4. At purge, remove only the object referenced by an expired, still-deleted post.
5. If removal fails, retain a retryable reference and log a safe operation identifier; do not log signed URLs or secrets.
6. Verify object paths are unique to one post and not shared with another resource before deletion.
7. Test timeout, partial failure, duplicate worker execution, and retry.

### Phase D — Database work (proposal only)

The existing `deleted_at` columns mean a new deleted timestamp column is not required.

Potential database changes, subject to query plans and review:
- Optional partial index on `(user_id, deleted_at DESC)` where `deleted_at IS NOT NULL`, only if `EXPLAIN (ANALYZE, BUFFERS)` on representative synthetic data justifies it.
- An atomic transition function or transaction boundary for restore/purge concurrency, if the backend's current transaction capabilities are insufficient.
- A purge retry ledger/table only if a reliable retry design cannot be achieved with existing records and safe operational logs.

No DDL is approved by this plan. Any executable migration must be separately reviewed and run only in a disposable development project first. Production execution requires a separate explicit approval.

### Phase E — API contract proposal

Proposed routes (not implemented):
- `GET /api/v1/community/recently-deleted?limit=...`
  - Auth required; owner-scoped; bounded pagination; excludes expired items or returns them only if the approved UX requires an expired state.
- `POST /api/v1/community/posts/:postId/restore`
  - Auth required; owner-only; atomic restore before expiry; idempotent response for already-active owner post; 404 for another user's/nonexistent post to avoid enumeration.
- Existing `DELETE /api/v1/community/posts/:postId`
  - Change only after authorization; soft-delete without immediate Storage removal.
- Purge worker
  - Internal scheduled process only; no user-accessible route and no client trigger.

Error behavior:
- 401 unauthenticated.
- 404 for non-owned, missing, or non-restorable post where this avoids existence disclosure.
- 409 only for a documented state conflict, not as a substitute for ownership checks.
- 410 may be used for an owner-visible expired item only if product UX explicitly needs that distinction.
- 5xx on infrastructure failure; do not report success if required state transition failed.

### Phase F — Test strategy

Use synthetic users A/B/C and synthetic media in a disposable Supabase project:
- Owner vs non-owner vs anonymous access.
- Deleted post hidden from feed/profile and active mutations.
- Restore just before, exactly at, and just after expiry using a controlled database clock.
- Preserve private visibility; never turn a private post public during restore.
- Media retained after soft-delete; restore generates a fresh signed URL; expired URL is not reused.
- Missing media, signed URL creation failure, Storage timeout and retry.
- Restore-vs-purge race; only one safe outcome wins.
- Duplicate delete/restore/purge calls are idempotent.
- Reports/moderation evidence survives according to approved policy.
- Two-way block behavior is consistent on all direct and list routes.
- Verify no secrets, signed URLs or private media paths appear in logs or responses.
- Run existing backend unit/integration tests and security regression suite; record exact commands and results.

### Phase G — Release gates

1. Review this plan and close open product/security decisions.
2. Implement in a dedicated feature branch, not directly on the default branch.
3. Add unit and API tests before behavior changes.
4. Validate SQL in a disposable development project and run Storage tests with synthetic objects.
5. Run the full backend CI suite and inspect diffs.
6. Review Supabase Security Advisor and verify effective grants/RLS.
7. Obtain separate explicit approval before any production migration, scheduler activation, purge execution, PR merge, or deployment.

## 3. Open decisions requiring owner confirmation

- Exact 30-day boundary: recommended expiry at or before the exact cutoff.
- Missing media on restore: restore post with explicit media warning, or block restore.
- Comments/replies and likes: retain through recovery window and restore with post (recommended).
- Reports: retain moderation evidence independently of post hard-delete (recommended).
- Two-way block behavior across all direct routes.
- Purge execution mechanism and operational owner.
- Whether to add a deleted-owner index after measuring query plans.

## 4. Explicit non-actions and limits

This is a plan only. No backend source code, frontend source code, database schema, row, grant, RLS policy, function, trigger, Storage bucket/object, scheduler, or environment variable was changed. No migration was executed. No automated tests were run. No paid resource was started. No PR was merged and nothing was deployed.

**Approval boundary:** Approval of this plan does not authorize implementation. Each production-impacting action remains subject to separate explicit approval.
