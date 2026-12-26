-- ============================================================================
-- 00732: AI usage rows for prompts from your own keywords
-- ============================================================================
-- prompt_improve_usage.feature says what an AI call was for, and its check
-- names every value it may have. 'keyword_import' (prompts from a keyword
-- list, 00666) holds its calls on the AI budget but was never added to it:
-- the hold was refused, so on a plan with an AI budget no list could be
-- written. server/src/lib/ai-usage-features.test.js checks that every feature
-- the server holds a call for is in this list.
--
-- Schema only. The check allows every value 00532's did and one more, so
-- every row passes it: added NOT VALID, with no scan of the table under its
-- lock, and no wait for the lock past 3 seconds, as 00532 did.

set lock_timeout = '3s';
alter table public.prompt_improve_usage
  drop constraint if exists prompt_improve_usage_feature_check,
  add constraint prompt_improve_usage_feature_check
    check (
      feature is null
      or feature in (
        'improve', 'content', 'action_center', 'quality', 'chat', 'agent', 'schedule', 'image',
        'ads', 'keyword_import'
      )
    ) not valid;
reset lock_timeout;
