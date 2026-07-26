-- TOP feed RPCs omitted author_address / app, so mirrored Twetch/Treechat posts
-- ranked correctly but rendered as "Anon" without app logos. Include both fields
-- so TOP matches NEW for overlay-backed identity.

CREATE OR REPLACE FUNCTION public.get_active_locks(
  current_block_height bigint,
  time_cutoff timestamp with time zone,
  page_limit integer,
  page_offset integer
)
RETURNS SETOF json
LANGUAGE plpgsql
SECURITY DEFINER
AS $function$
BEGIN
  RETURN QUERY
  WITH active_likes AS (
    SELECT
      l.post_txid,
      SUM(l.sats_amount) AS total_locked_sats,
      COUNT(l.txid) AS total_locks
    FROM likes l
    WHERE
      l.is_spent = false
      AND (l.unlock_height IS NULL OR l.unlock_height > current_block_height)
    GROUP BY l.post_txid
  )
  SELECT
    json_build_object(
      'txid', p.txid,
      'content', p.content,
      'has_image', p.has_image,
      'created_at', p.created_at,
      'user_id', p.user_id,
      'author_address', p.author_address,
      'app', p.app,
      'profile', json_build_object(
        'user_id', prof.user_id,
        'username', prof.username,
        'avatar_url', prof.avatar_url
      ),
      'total_locked_sats', al.total_locked_sats,
      'total_locks', al.total_locks,
      'reply_count', (
        SELECT COUNT(*)
        FROM replies r
        WHERE r.post_txid = p.txid
      ),
      'likes', COALESCE(
        (
          SELECT json_agg(
            json_build_object(
              'txid', l.txid,
              'user_id', l.user_id,
              'sats_amount', l.sats_amount,
              'blocks_locked', l.blocks_locked,
              'block_height', l.block_height,
              'unlock_height', l.unlock_height,
              'is_spent', l.is_spent,
              'spent_txid', l.spent_txid,
              'created_at', l.created_at,
              'liker_profile', json_build_object(
                'user_id', lp.user_id,
                'username', lp.username,
                'avatar_url', lp.avatar_url
              )
            )
          )
          FROM likes l
          LEFT JOIN profiles lp ON l.user_id = lp.user_id
          WHERE l.post_txid = p.txid
            AND l.is_spent = false
            AND (l.unlock_height IS NULL OR l.unlock_height > current_block_height)
        ),
        '[]'::json
      ),
      'super_likes', '[]'::json
    )
  FROM posts p
  LEFT JOIN profiles prof ON p.user_id = prof.user_id
  INNER JOIN active_likes al ON p.txid = al.post_txid
  WHERE
    p.created_at >= time_cutoff
    AND al.total_locked_sats > 0
  ORDER BY al.total_locked_sats DESC
  LIMIT page_limit
  OFFSET page_offset;
END;
$function$;

CREATE OR REPLACE FUNCTION public.get_profile_top_posts(
  current_block_height integer,
  profile_user_id uuid,
  page_limit integer,
  page_offset integer
)
RETURNS SETOF json
LANGUAGE plpgsql
STABLE
AS $function$
BEGIN
  RETURN QUERY
  WITH active_likes AS (
    SELECT
      l.post_txid,
      SUM(l.sats_amount) AS total_locked_sats,
      COUNT(l.txid) AS total_locks
    FROM likes l
    WHERE
      l.is_spent = false
      AND (l.unlock_height IS NULL OR l.unlock_height > current_block_height)
    GROUP BY l.post_txid
  )
  SELECT json_build_object(
    'txid', p.txid,
    'content', p.content,
    'has_image', p.has_image,
    'created_at', p.created_at,
    'user_id', p.user_id,
    'author_address', p.author_address,
    'app', p.app,
    'profile', json_build_object(
      'user_id', prof.user_id,
      'username', prof.username,
      'avatar_url', prof.avatar_url
    ),
    'total_locked_sats', al.total_locked_sats,
    'total_locks', al.total_locks,
    'reply_count', (
      SELECT COUNT(*)
      FROM replies r
      WHERE r.post_txid = p.txid
    ),
    'likes', COALESCE(
      (
        SELECT json_agg(
          json_build_object(
            'txid', l.txid,
            'user_id', l.user_id,
            'sats_amount', l.sats_amount,
            'blocks_locked', l.blocks_locked,
            'block_height', l.block_height,
            'unlock_height', l.unlock_height,
            'is_spent', l.is_spent,
            'spent_txid', l.spent_txid,
            'created_at', l.created_at,
            'liker_profile', json_build_object(
              'user_id', lp.user_id,
              'username', lp.username,
              'avatar_url', lp.avatar_url
            )
          )
        )
        FROM likes l
        LEFT JOIN profiles lp ON l.user_id = lp.user_id
        WHERE l.post_txid = p.txid
          AND l.is_spent = false
          AND (l.unlock_height IS NULL OR l.unlock_height > current_block_height)
      ),
      '[]'::json
    ),
    'super_likes', '[]'::json
  )
  FROM posts p
  LEFT JOIN profiles prof ON p.user_id = prof.user_id
  INNER JOIN active_likes al ON p.txid = al.post_txid
  WHERE p.user_id = profile_user_id
    AND al.total_locked_sats > 0
  ORDER BY al.total_locked_sats DESC
  LIMIT page_limit
  OFFSET page_offset;
END;
$function$;
