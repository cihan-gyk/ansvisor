-- ============================================================================
-- 00731: Prompts from your keywords: look before writing
-- ============================================================================
-- A keyword list (keyword_imports, 00666) is grouped and then waits: the
-- person sees its groups, each with a funnel stage, unticks the ones they
-- don't want and only then has their prompts written.
--
--   - keyword_imports.stages: the stages the person ticked, all three for
--     Auto. Null on an import made before this, which keeps its `stage`.
--   - keyword_import_groups.stage: the group's stage, from its keywords'
--     words (server/src/lib/keyword-stages.js) or the person's pick. Null:
--     the model picks one as it writes the group.
--   - keyword_import_groups.skipped: unticked in a round; it waits after the
--     groups nobody passed over.
--   - keyword_import_groups.topic_name: the new topic its prompts go under
--     (server/src/lib/keyword-topics.js), when none of the brand's fits; it
--     becomes a topic only once one of its prompts is tracked. Null beside a
--     topic_id, and on a group from before this.
--
-- Schema only: nullable or defaulted columns on small tables, applies in
-- seconds. The app before this reads and writes on as it did.

alter table public.keyword_imports
  add column if not exists stages text[];
alter table public.keyword_imports
  drop constraint if exists keyword_imports_stages_check;
alter table public.keyword_imports
  add constraint keyword_imports_stages_check check (
    stages is null
    or (cardinality(stages) between 1 and 3
        and stages <@ array['learn', 'compare', 'choose']::text[])
  );

alter table public.keyword_import_groups
  add column if not exists stage text;
alter table public.keyword_import_groups
  drop constraint if exists keyword_import_groups_stage_check;
alter table public.keyword_import_groups
  add constraint keyword_import_groups_stage_check check (
    stage is null or stage in ('learn', 'compare', 'choose')
  );

alter table public.keyword_import_groups
  add column if not exists skipped boolean not null default false;

alter table public.keyword_import_groups
  add column if not exists topic_name text;
alter table public.keyword_import_groups
  drop constraint if exists keyword_import_groups_topic_name_check;
alter table public.keyword_import_groups
  add constraint keyword_import_groups_topic_name_check check (
    topic_name is null or char_length(topic_name) <= 60
  );

notify pgrst, 'reload schema';
