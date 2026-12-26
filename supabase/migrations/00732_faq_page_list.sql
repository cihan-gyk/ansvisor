-- ============================================================================
-- 00732: Content › FAQs' page list on a large site (#3867)
-- ============================================================================
-- The Pages step lists a brand's own pages: up to 5,000 addresses of its
-- sitemap (site_sitemap_urls, 00581) and its whole catalog.
--
--   * site_sitemap_reads: how a brand's last sitemap read went: whether the
--     sitemap holds more than was kept, and how many addresses it lists when
--     all of it was read (null when not). Written with site_sitemap_urls when
--     the page inventory refreshes, so a large site is told that its list
--     isn't the whole of it.
--   * faq_catalog_pages(): a brand's catalog products that no FAQ page row
--     (faq_pages, 00709) is about yet, by title, a page at a time, with how
--     many there are. The ones with a row are listed before them, by what is
--     known of their FAQ, so they can't be in both.
--
-- A new, empty table and a function: it applies in seconds. Server only.

create table if not exists public.site_sitemap_reads (
  brand_id uuid primary key references public.brands(id) on delete cascade,
  -- The sitemap lists more addresses than were kept or read.
  has_more boolean not null default false,
  -- Addresses it lists, when every file of it was read to its end.
  listed integer check (listed is null or listed >= 0),
  read_at timestamptz not null default now()
);

comment on table public.site_sitemap_reads is
  'Page inventory (00732): whether a brand''s sitemap lists more addresses than site_sitemap_urls keeps, from its last read. Server only.';

alter table public.site_sitemap_reads enable row level security;

revoke all on table public.site_sitemap_reads from public, anon, authenticated;
grant all on table public.site_sitemap_reads to service_role;
-- No grant and no policy for a session (anon, authenticated): it reads no row.

create or replace function public.faq_catalog_pages(
  p_brand_id uuid,
  p_search text default '',
  p_offset integer default 0,
  p_limit integer default 0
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

revoke all on function public.faq_catalog_pages(uuid, text, integer, integer)
  from public, anon, authenticated;
grant execute on function public.faq_catalog_pages(uuid, text, integer, integer)
  to service_role;

notify pgrst, 'reload schema';
