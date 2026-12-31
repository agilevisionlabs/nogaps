-- ─── Plain-Text Search Excerpt Content on Pages ─────────────────────────────

ALTER TABLE "pages"
  ADD COLUMN IF NOT EXISTS "content_plain" text;
