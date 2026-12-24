# Community Post Lifecycle — Test Plan (Draft)

Status: Draft only. This document does not authorize schema changes, migrations, API implementation, scheduled jobs, storage deletion, merge, or deployment.

Related design: docs/community-post-lifecycle-design-draft.md
Retention decision: Recently Deleted is retained for **30 days from deleted_at (UTC)**.

## 1. Verified baseline to preserve

The live Supabase project was inspected read-only on 2026-12-24.

- Project: SAMBATH-AI-MUSIC (ogmbgoqukzingsmeuwjb).
- public.community_posts currently has id, user_id, body, visibility, song_task_id, media_bucket, media_path, media_mime_type, media_size, counters, timestamps, and nullable deleted_at.
- public.community_comments currently has nullable deleted_at and parent_comment_id; replies are constrained to the same post.
- public.community_user_blocks and public.community_reports exist.
- public.user_song_library already has nullable archived_at; this is the user's song library and must not be repurposed as Community Post archive state.
- RLS is enabled on the inspected community tables. The read-only pg_policies inspection returned no policies for community_posts, community_comments, community_user_blocks, community_reports, or user_song_library. The read-only table-grant inspection showed postgres and service_role grants for the inspected community tables, with no anon/authenticated grants returned. This supports a backend-mediated access design, but verify every relevant table and effective role before release. Do not infer that RLS alone authorizes a client.
- Backend server.js initializes its Supabase client from the server-side SUPABASE_SECRET_KEY environment variable; requireAuth validates the supplied bearer token with auth.getUser(token), then loads the profile. Community write routes generally include owner filters (user_id = req.user.id). Keep the secret key server-only; never expose it in frontend bundles or logs.
- The music-audio bucket is private. The inspected storage.objects policy list contained no explicit policies for music-audio; the backend uploads and signs community media URLs server-side. Signed URLs are currently created with a 3600-second lifetime. Test URL expiry, authorization before issuing URLs, and the effect of URL forwarding.
- Current community post delete code sets deleted_at and then immediately attempts Storage removal for the post media. This is incompatible with full media restore during the chosen 30-day window and must be changed only in a separately approved implementation.
- The feed query excludes posts from users blocked by the current viewer; the creator profile route checks both block directions. Add a regression test to decide and enforce consistent two-way block behavior across feed, profile, comments, saved lists, and media.
- Existing migrations include the community feed, post media, and comment replies migrations. No lifecycle migration has been applied as part of this draft.

## 2. Test environment and identities

Use a disposable Supabase development project/branch only after separately approved and cost-reviewed. Never use production user data for destructive tests.

Prepare:
- User A: post owner.
- User B: unrelated authenticated user.
- User C: blocked user (with A/B block relationship varied per case).
- Anonymous client.
- Backend service-role execution context, kept server-side and never exposed to clients.

All test records and media must be synthetic. Record project ref, migration version, test run ID, and cleanup outcome.

## 3. Authorization and RLS matrix

For every proposed endpoint and table operation, verify:

| Actor | Read own active post | Read another user's private post | Read own deleted post | Restore own post | Restore another user's post | Permanently purge |
|---|---:|---:|---:|---:|---:|---:|
| Anonymous | Deny | Deny | Deny | Deny | Deny | Deny |
| User A (owner) | Allow | Deny | Allow via Recently Deleted only | Allow within 30 days | Deny | Deny |
| User B (non-owner) | Allow only if public and not blocked | Deny | Deny | Deny | Deny | Deny |
| Backend maintenance worker | Scoped job only | No general feed access | Expired candidates only | N/A | N/A | Only after expiry and safeguards |

- Test object-ID substitution (B submits A's post ID) on every route.
- Test user_id reassignment attempts and mass assignment of ownership, visibility, deletion timestamps, and media paths.
- Verify API authorization and database grants/RLS as separate layers.
- If backend service role is used, ensure it performs explicit owner checks; service-role bypass must not become the authorization policy.

## 4. Recently Deleted and 30-day retention

1. Owner deletes an active post: set deleted_at once; it disappears from public feed, creator feed, search, and ordinary post lists.
2. Owner's Recently Deleted list returns only their own eligible deleted posts.
3. User B and anonymous clients cannot enumerate or fetch deleted posts.
4. Restore is allowed only while deleted_at is within the 30-day retention window.
5. Boundary tests use a controlled clock:
   - just before expiry: restore allowed;
   - exactly at expiry: follow one documented inclusive/exclusive rule consistently;
   - just after expiry: restore denied and eligible for purge.
6. Use UTC timestamps and database time for eligibility; verify daylight-saving and client timezone changes do not affect the deadline.
7. Repeated delete and restore requests are idempotent and do not extend the original 30-day window unless the product explicitly defines a new deletion event.
8. Restore returns the post to its previous visibility and preserves content, linked song, counters, and media references.
9. Deleted posts are excluded from comment creation, likes, shares, and other active-post mutations.
10. Confirm how comments/replies are retained and restored with a post; do not silently hard-delete them.

## 5. Media retention and recovery

- Soft-delete must not immediately remove the Storage object.
- Keep bucket and object path metadata during the retention window.
- Owner restore obtains a fresh, short-lived signed URL (never reuse an expired URL).
- Verify private media cannot be fetched by guessing the object path or using another user's session.
- At expiry, purge only media belonging to posts whose retention period has elapsed and which have not been restored.
- Simulate Storage deletion timeout, partial failure, duplicate worker execution, and retry.
- A failed Storage deletion must remain observable and retryable; do not erase the database path before confirmed object deletion.
- Purge must be idempotent and batched with bounded work; log counts and failures without logging signed URLs or secrets.
- Confirm whether any media object is shared/referenced elsewhere before deletion.

## 6. Saved Posts

- A user can save and unsave a public post that they are allowed to view.
- Saved list is private to the saver; A cannot read B's saved-post records.
- Duplicate save requests do not create duplicate rows.
- Unsave of a non-owned saved relation does not affect another user's record.
- Deleted, private, or newly blocked content is not exposed through saved-list joins.
- Define behavior when the source post is deleted or permanently purged (hide, retain tombstone, or cascade) before implementation.

## 7. Archive and Pin

- Archive/unarchive is owner-only and does not change post visibility.
- Archived posts remain excluded from public surfaces only if the approved product behavior explicitly says so; otherwise archive is a private organization state. Confirm before implementation.
- Restore preserves prior archive state.
- Pin/unpin is owner-only; non-owners cannot pin or alter pin metadata.
- Pin limit and scope are **not yet approved**. The earlier one-pin-per-creator proposal is a pending product decision, not a requirement.
- Verify pin ordering is deterministic and does not leak private posts.

## 8. Comment controls and replies

- Default comment behavior remains enabled unless a post owner explicitly disables it.
- When disabled, both UI and API reject new top-level comments and replies.
- Existing comments remain readable according to post visibility and moderation rules.
- Owner can re-enable comments; restore must preserve the pre-delete setting.
- Verify one-level reply constraint and same-post parent relationship.
- Verify comment owner deletion remains owner-only and does not decrement counters incorrectly.
- The proposed comments_enabled field is not present in the inspected baseline; do not treat it as implemented.

## 9. Privacy, blocks, and signed media

- Preserve the current supported visibility values (public/private) unless a separate product decision adds more.
- No followers-only behavior is assumed; a follower model was not established by the inspected baseline.
- Test both block directions against feed, creator profile, comments, saved lists, and media access.
- Private media URLs must be short-lived and generated only after authorization.
- Reports and moderation access remain separate from owner restore permissions.

## 10. API contract and resilience

For every proposed endpoint:
- Require authentication where appropriate; validate UUIDs and request bodies.
- Enforce ownership on the server, not only in the client.
- Apply pagination limits and stable ordering.
- Return consistent not-found/forbidden behavior without leaking whether another user's private/deleted post exists.
- Prevent mass assignment of protected fields.
- Test concurrent restore/purge race: only one terminal outcome may win safely.
- Test network retry and duplicate requests.
- Verify audit events for delete, restore, and permanent purge without storing secrets.

## 11. Mobile and browser acceptance

After implementation is separately approved:
- Android phone: Recently Deleted list, empty state, countdown/expiry label, restore confirmation, success/error states.
- Small-screen layout and Khmer/English language toggle.
- Loading, offline, retry, and expired-item states.
- Restored post appears in the correct feed/profile and media plays/loads without stopping unrelated playback.
- Keyboard/accessibility labels and screen-reader announcements for destructive actions.

## 12. CI execution order and release gates

1. Static SQL/migration review; confirm no production target.
2. Unit tests for retention calculation and state transitions using a fake clock.
3. API authorization tests with A/B/C/anonymous identities.
4. Database integration tests for constraints, grants, and RLS.
5. Storage lifecycle tests with disposable objects.
6. Concurrency, retry, and purge idempotency tests.
7. Browser/mobile regression tests.
8. Review Supabase security/performance findings and verify no new critical/high findings.
9. Require explicit owner approval before any production migration, scheduler activation, storage purge, merge, or deployment.

## 13. Open decisions before implementation

- Confirm the intended direct-client versus backend-service-role access model, because inspected RLS-enabled community tables currently show no policies.
- Confirm whether archive is a private organizer state or removes posts from public surfaces.
- Decide pin limit and whether pins apply to profile, feed, or both.
- Decide how comments are treated when a post is deleted/restored.
- Decide behavior of saved-post references after source deletion/purge.
- Define inclusive/exclusive 30-day boundary and user-facing countdown wording.
- Choose and approve a purge execution mechanism; none is assumed active by this draft.

## 14. Additional security audit observations (read-only)

- Supabase Security Advisor reported a warning that leaked-password protection is disabled.
- Supabase Security Advisor reported that authenticated users can execute public.is_admin() as a SECURITY DEFINER function. Review whether browser clients need this RPC; if not, plan a least-privilege permission change after separate approval. No function or grant was changed during this audit.
- GitHub search of the frontend repository for SUPABASE_SECRET_KEY returned no matches. This is a narrow search result, not proof that no secret or equivalent credential exists in every built artifact; inspect release bundles and deployment configuration before launch.
- The music-audio bucket is private, which is appropriate for server-mediated signed URL delivery. Do not make it public to simplify Community media display.

## 15. Explicit non-actions

This is a test-plan document only. The Supabase inspection used read-only metadata and SELECT queries. No database schema, RLS policy, grant, table, row, function, trigger, bucket, object, scheduler, API, or frontend code was changed. No migration was executed, no test was run, no branch was created, no paid resource was started, and no merge or deployment was performed.
