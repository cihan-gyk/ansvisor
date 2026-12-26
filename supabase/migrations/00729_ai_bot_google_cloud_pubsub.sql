-- ============================================================================
-- 00729: Google Cloud CDN for AI bot traffic (#2168)
-- ============================================================================
-- A Cloud Logging sink sends the load balancer's request logs to a Pub/Sub
-- topic, whose push subscription posts them to /bots/ingest, one a request.
-- Pub/Sub sends the connection's secret as the audience of the token it signs
-- in with. The entries are read by server/src/lib/bot-log-formats.js; the
-- existing verification pipeline still checks the user agent and published
-- source IP ranges before storage.
-- Schema only: a check constraint swap on a small table.

alter table public.ai_bot_connections
  drop constraint if exists ai_bot_connections_kind_check;
alter table public.ai_bot_connections
  add constraint ai_bot_connections_kind_check check (
    kind in (
      'cloudflare_worker', 'cloudflare_logpush', 'vercel_drain',
      'log_webhook', 'log_upload', 'fastly_log_stream', 'netlify_log_drain',
      'akamai_datastream', 'cloudfront_firehose', 'google_cloud_pubsub'
    )
  );

notify pgrst, 'reload schema';
