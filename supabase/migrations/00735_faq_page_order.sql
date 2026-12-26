-- 00735: which pages come first in Content › FAQs (#3867)
--
-- The list puts the pages with no FAQ first; within them it now goes by what
-- is measured for each: AI citations and visits (site_pages, the last 30
-- days) and Google's impressions (gsc_page_stats, the last 28 days it
-- reported). Schema and functions only, nothing to backfill.
--
--   faq_page_signals   a brand's measured pages, at most p_limit, each with
--                      the catalog product whose page it is
--   faq_catalog_pages  (00733) takes p_except: the products listed already,
--                      with the measured pages. Left out, it works as before.

create or replace function public.faq_page_signals(
  p_brand_id uuid,
  p_limit integer default 3000
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with last_day as (
    select max(g.date) as day
    from public.gsc_page_stats g
    where g.brand_id = p_brand_id
  ),
  measured as (
    select s.url, s.ai_citations::bigint as citations, s.ga_sessions::bigint as visits,
           0::bigint as views
    from public.site_pages s
    where s.brand_id = p_brand_id and (s.ai_citations > 0 or s.ga_sessions > 0)
    union all
    select g.page, 0, 0, sum(g.impressions)::bigint
    from public.gsc_page_stats g, last_day l
    where g.brand_id = p_brand_id
      and g.date > l.day - 28
      and l.day > current_date - 60
    group by g.page
    having sum(g.impressions) > 0
  ),
  -- One page however it is written: host without www, no query, no last slash.
  by_page as (
    select
      rtrim(regexp_replace(lower(m.url), '^https?://(www\.)?|[?#].*$', '', 'g'), '/') as page_key,
      min(m.url) as url,
      sum(m.citations)::bigint as citations,
      sum(m.visits)::bigint as visits,
      sum(m.views)::bigint as views
    from measured m
    group by 1
  ),
  top as materialized (
    select b.*
    from by_page b
    order by b.citations desc, b.visits desc, b.views desc, b.page_key
    limit least(greatest(coalesce(p_limit, 0), 0), 5000)
  ),
  product as materialized (
    select distinct on (p.page_key) p.page_key, p.id, p.title, p.url
    from (
      select
        rtrim(regexp_replace(lower(c.url), '^https?://(www\.)?|[?#].*$', '', 'g'), '/') as page_key,
        c.id, c.title, c.url
      from public.catalog_products c
      where c.brand_id = p_brand_id and c.removed_at is null and c.url is not null
    ) p
    where p.page_key in (select t.page_key from top t)
    order by p.page_key, p.title, p.id
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'url', t.url,
        'citations', t.citations,
        'visits', t.visits,
        'views', t.views,
        'product', case when p.id is null then null
          else jsonb_build_object('id', p.id, 'title', p.title, 'url', p.url) end)
      order by t.citations desc, t.visits desc, t.views desc, t.page_key),
    '[]'::jsonb)
  from top t
  left join product p on p.page_key = t.page_key;
$$;

revoke all on function public.faq_page_signals(uuid, integer) from public, anon, authenticated;
grant execute on function public.faq_page_signals(uuid, integer) to service_role;

comment on function public.faq_page_signals(uuid, integer) is
  'Content › FAQs (00735): a brand''s pages with AI citations or visits in the last 30 days (site_pages) or Google impressions in the last 28 days reported (gsc_page_stats), the most cited, visited and seen first, each with its catalog product. Service role only.';

-- A new parameter is a new function: the old one goes, so that a call naming
-- its four parameters has one to go to.
drop function if exists public.faq_catalog_pages(uuid, text, integer, integer);

create or replace function public.faq_catalog_pages(
  p_brand_id uuid,
  p_search text default '',
  p_offset integer default 0,
  p_limit integer default 0,
  p_except uuid[] default '{}'
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with free as materialized (
    select c.id, c.title, c.url
    from public.catalog_products c
    where c.brand_id = p_brand_id
      and c.removed_at is null
      and c.url is not null
      and not exists (
        select 1 from public.faq_pages p
        where p.brand_id = p_brand_id and p.product_id = c.id
      )
      and not exists (
        select 1 from unnest(p_except) as e(id) where e.id = c.id
      )
  ),
  hit as materialized (
    select f.id, f.title, f.url
    from free f
    where coalesce(p_search, '') = ''
      or strpos(lower(f.title), lower(p_search)) > 0
  ),
  shown as (
    select h.id, h.title, h.url
    from hit h
    order by h.title, h.id
    limit least(greatest(coalesce(p_limit, 0), 0), 1000)
    offset greatest(coalesce(p_offset, 0), 0)
  )
  select jsonb_build_object(
    'all', (select count(*) from free),
    'total', (select count(*) from hit),
    'rows', coalesce(
      (select jsonb_agg(to_jsonb(s) order by s.title, s.id) from shown s), '[]'::jsonb));
$$;

revoke all on function public.faq_catalog_pages(uuid, text, integer, integer, uuid[])
  from public, anon, authenticated;
grant execute on function public.faq_catalog_pages(uuid, text, integer, integer, uuid[])
  to service_role;

comment on function public.faq_catalog_pages(uuid, text, integer, integer, uuid[]) is
  'Content › FAQs (00733, 00735): a page of the catalog''s products that have no faq_pages row and aren''t in p_except, by title, with how many there are and how many the search finds. Service role only.';

notify pgrst, 'reload schema';
