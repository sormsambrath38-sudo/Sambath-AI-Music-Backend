-- Community post media metadata. Files remain in the existing private music-audio bucket.
-- Storage operations are performed by the authenticated backend service; no public bucket or new bucket is created.
ALTER TABLE public.community_posts
  ADD COLUMN IF NOT EXISTS media_bucket text,
  ADD COLUMN IF NOT EXISTS media_path text,
  ADD COLUMN IF NOT EXISTS media_mime_type text,
  ADD COLUMN IF NOT EXISTS media_size bigint;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'community_posts_media_metadata_consistent'
      AND conrelid = 'public.community_posts'::regclass
  ) THEN
    ALTER TABLE public.community_posts
      ADD CONSTRAINT community_posts_media_metadata_consistent
      CHECK (
        (media_bucket IS NULL AND media_path IS NULL AND media_mime_type IS NULL AND media_size IS NULL)
        OR
        (media_bucket = 'music-audio'
          AND media_path LIKE 'community/%'
          AND media_mime_type IN ('image/jpeg','image/png','image/webp','video/mp4','video/webm')
          AND media_size > 0
          AND media_size <= 20971520)
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS community_posts_media_path_idx
  ON public.community_posts (media_bucket, media_path)
  WHERE media_path IS NOT NULL;
