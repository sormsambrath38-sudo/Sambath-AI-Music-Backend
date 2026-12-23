-- Add one-level threaded replies to Community comments.
-- Existing comments remain top-level because parent_comment_id is nullable.
ALTER TABLE public.community_comments
  ADD COLUMN IF NOT EXISTS parent_comment_id uuid;

-- Composite key ensures a reply can only reference a comment on the same post.
CREATE UNIQUE INDEX IF NOT EXISTS community_comments_id_post_id_uidx
  ON public.community_comments (id, post_id);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'community_comments_parent_same_post_fkey'
      AND conrelid = 'public.community_comments'::regclass
  ) THEN
    ALTER TABLE public.community_comments
      ADD CONSTRAINT community_comments_parent_same_post_fkey
      FOREIGN KEY (parent_comment_id, post_id)
      REFERENCES public.community_comments (id, post_id)
      ON DELETE RESTRICT;
  END IF;
END $$;

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'community_comments_no_self_parent_check'
      AND conrelid = 'public.community_comments'::regclass
  ) THEN
    ALTER TABLE public.community_comments
      ADD CONSTRAINT community_comments_no_self_parent_check
      CHECK (parent_comment_id IS NULL OR parent_comment_id <> id);
  END IF;
END $guard$;

CREATE INDEX IF NOT EXISTS community_comments_post_parent_created_idx
  ON public.community_comments (post_id, parent_comment_id, created_at)
  WHERE deleted_at IS NULL;

-- RLS remains enabled; application access continues through the authenticated backend service.
