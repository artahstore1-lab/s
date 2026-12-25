-- ERTAH — Migration 012: privacy-preserving page-view analytics + review moderation default
--
-- page_views stores ONLY an internal path, an optional referrer host, and a
-- timestamp. No IP address, user agent, user id, query string, or any other
-- personal data is recorded. Writes/reads happen exclusively through the
-- Worker API with the service_role key (POST /api/analytics/pageview,
-- GET /api/admin/analytics); there are deliberately no RLS policies, so
-- anon/authenticated can neither read nor write even if a grant slips in.
--
-- Reviews must be moderated before they appear publicly: new rows default
-- to is_approved = false (the API also inserts false explicitly). Existing
-- approved rows are untouched.

CREATE TABLE IF NOT EXISTS public.page_views (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  path text NOT NULL CHECK (
    length(path) BETWEEN 1 AND 512
    AND path LIKE '/%'
    AND path NOT LIKE '//%'
    AND position('?' IN path) = 0
    AND position('#' IN path) = 0
    AND position('\' IN path) = 0
  ),
  referrer_host text NULL CHECK (
    referrer_host IS NULL
    OR (
      length(referrer_host) BETWEEN 1 AND 253
      AND referrer_host ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
    )
  ),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.page_views ENABLE ROW LEVEL SECURITY;
-- No policies on purpose: RLS with zero policies denies anon/authenticated.

-- Default privileges (migrations 009/011) auto-grant DML on new tables to
-- anon/authenticated/service_role, so revoke explicitly and re-grant only
-- what the server needs.
REVOKE ALL ON public.page_views FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT ON public.page_views TO service_role;

CREATE INDEX IF NOT EXISTS idx_page_views_created_at
  ON public.page_views (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_page_views_path_created_at
  ON public.page_views (path, created_at DESC);

-- New reviews require moderation before public display.
ALTER TABLE public.reviews
  ALTER COLUMN is_approved SET DEFAULT false;
