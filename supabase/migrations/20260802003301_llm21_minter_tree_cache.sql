-- Cache reconstructed LLM21 minter tree JSON so /tree does not page overlay
-- history on every request. Rebuild via GET /api/overlay/minters/tree?refresh=1.

CREATE TABLE IF NOT EXISTS public.llm21_minter_trees (
  origin_id text PRIMARY KEY,
  payload jsonb NOT NULL,
  output_count integer NOT NULL DEFAULT 0,
  spent_output_count integer NOT NULL DEFAULT 0,
  live_output_count integer NOT NULL DEFAULT 0,
  max_depth integer NOT NULL DEFAULT 0,
  liked_branch_count integer NOT NULL DEFAULT 0,
  refreshed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.llm21_minter_trees IS
  'Cached MintTreeResponse JSON for the LockLikeMint fractal tree UI';

ALTER TABLE public.llm21_minter_trees ENABLE ROW LEVEL SECURITY;

-- Service role (API) bypasses RLS. No anon/authenticated policies — cache is
-- only read/written through the Next.js overlay tree route.
