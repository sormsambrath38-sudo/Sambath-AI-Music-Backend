# Community Post Lifecycle — Design Draft

**Status:** Proposal only — NOT approved for database execution or deployment.  
**Retention decision:** Recently Deleted items are retained for 30 days from deletion.

## Goals

Design Saved Posts, Pinning, Archive, Recently Deleted/Restore, privacy and comment controls without changing existing production data or behavior in this phase.

## Existing behavior confirmed during code audit

- `community_posts` already has `visibility`, `deleted_at`, `user_id`, `comment_count` and timestamps used by current routes.
- Feed queries exclude rows with non-null `deleted_at` and include public posts plus the signed-in user's own posts.
- The current DELETE route soft-deletes the row, then immediately attempts to remove its media object from the private `music-audio` bucket. This is incompatible with reliable 30-day restore.
- Community media metadata stores a bucket/path and the current media migration limits media size and MIME types.
- Comment replies have a separate migration and one-level parent relationship.

## Proposed lifecycle

1. **Active:** visible according to visibility and owner controls.
2. **Archived:** owner-only; excluded from public feed/profile discovery, but available in the owner's archive.
3. **Recently Deleted:** owner-only; `deleted_at` set, hidden from feed/profile/comments; media retained during the recovery window.
4. **Restored:** owner may restore within 30 days; restore returns to the prior visibility/archive state.
5. **Permanently Deleted:** after 30 days, remove media and permanently purge the row/related dependent data according to a reviewed retention policy.

Retention is measured from `deleted_at` in UTC. A scheduled purge must process only records whose `deleted_at <= now() - interval '30 days'`. The purge must be idempotent, batched, observable, and retry-safe. Do not delete media at the initial soft-delete step.

## Proposed data model (not executable migration)

### Saved posts
A separate `community_saved_posts` relation:
- `user_id` references the authenticated saver.
- `post_id` references the saved post.
- `created_at` timestamp.
- Unique constraint on (`user_id`, `post_id`).
- RLS: a user can list/add/remove only their own saves. Saving never changes the source post.

Saved lists must exclude deleted posts and posts no longer visible to the requesting user.

### Pinning
Use owner-controlled pin metadata on `community_posts` (candidate: `pinned_at`) rather than a separate global pin table. Enforce owner-only pin/unpin, and decide a product cap before implementation (proposal: one pinned post per creator for the first release). Pinned posts must remain subject to visibility and deletion rules.

### Archive and restore state
Candidate fields on `community_posts`:
- `archived_at timestamptz null`
- `deleted_at timestamptz null` (existing)
- Optional `pre_delete_archived_at` only if needed to preserve prior archive state; alternatively retain `archived_at` unchanged while deleted.

Restore is owner-only, valid only before the 30-day deadline, and must not make a formerly private post public. The API should return 404 for another user's item to avoid leaking existence.

### Comment controls
Candidate `comments_enabled boolean not null default true` on posts. The comment-create API must enforce this server-side. Existing comments should remain readable according to post visibility unless product policy explicitly changes that.

### Privacy
Keep current public/private semantics for the first iteration. Validate allowed values server-side and ensure feed, creator profile, post detail, saved-post lists, comments and signed media URLs all apply the same visibility rules. Do not introduce followers-only until a relationship/follow model exists.

## API proposal (not implemented)

- `GET /api/v1/community/saved-posts`
- `PUT /api/v1/community/posts/:postId/save`
- `DELETE /api/v1/community/posts/:postId/save`
- `PUT /api/v1/community/posts/:postId/pin`
- `DELETE /api/v1/community/posts/:postId/pin`
- `GET /api/v1/community/archive`
- `PUT /api/v1/community/posts/:postId/archive`
- `DELETE /api/v1/community/posts/:postId/archive` (unarchive)
- `GET /api/v1/community/recently-deleted`
- `POST /api/v1/community/posts/:postId/restore`
- `PATCH /api/v1/community/posts/:postId/comment-settings`

All routes require authentication, validate UUIDs and ownership, use bounded pagination, and must not trust a client-supplied user ID.

## Media retention and purge safety

- On soft delete, retain the media object; do not remove it immediately.
- Restore must validate the media object exists and issue a fresh short-lived signed URL.
- After the 30-day deadline, purge media only after confirming the database row is still deleted and expired.
- If media deletion fails, keep a retryable purge record/log; never erase the only reference before cleanup succeeds.
- Never expose permanent storage paths or public bucket URLs to clients.

## Security and test requirements before implementation

- RLS enabled and explicit owner-scoped policies for every new table/column access.
- Test cross-user save/list/delete, pin/unpin, archive/restore and private media access.
- Test deleted/private posts are absent from public feed, creator profiles and saved lists.
- Test 30-day boundary, timezone/UTC handling, retry/idempotency and media cleanup failure.
- Test comment-disabled posts reject new comments at the API, not just in UI.
- Review indexes, FK delete behavior and existing triggers/counters before writing a migration.

## Out of scope for this draft

No database migration execution, Supabase changes, backend route changes, frontend UI changes, cron/scheduler activation, storage deletion, merge to main, or deployment. This document is design-only and requires explicit approval before implementation.
