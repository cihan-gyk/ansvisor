-- ============================================================================
-- 00735: Prompts from your keywords: what a group is about in the catalog
-- ============================================================================
-- A store's keyword groups (keyword_import_groups, 00666) are matched to its
-- catalog as they are grouped (server/src/lib/keyword-catalog.js), so their
-- prompts are written with its real prices, and a prompt tracked from one
-- remembers it (prompts.source_data, 00525).
--
--   - keyword_import_groups.catalog_category_id: the category the group is
--     about, by its words or the person's pick.
--   - keyword_import_groups.catalog_product_id: the product it names instead.
--     One of the two at most; both null when nothing in the catalog fits, the
--     person cleared it, or the brand has no catalog.
--
-- Schema only: nullable columns on a small table, applies in seconds. The app
-- before this reads and writes on as it did.

alter table public.keyword_import_groups
  add column if not exists catalog_category_id uuid
    references public.catalog_categories(id) on delete set null;
alter table public.keyword_import_groups
  add column if not exists catalog_product_id uuid
    references public.catalog_products(id) on delete set null;

alter table public.keyword_import_groups
  drop constraint if exists keyword_import_groups_catalog_check;
alter table public.keyword_import_groups
  add constraint keyword_import_groups_catalog_check check (
    catalog_category_id is null or catalog_product_id is null
  );

-- A category or product deleted (a catalog removed) finds its groups by these.
create index if not exists keyword_import_groups_catalog_category_idx
  on public.keyword_import_groups (catalog_category_id)
  where catalog_category_id is not null;
create index if not exists keyword_import_groups_catalog_product_idx
  on public.keyword_import_groups (catalog_product_id)
  where catalog_product_id is not null;

notify pgrst, 'reload schema';
