-- ============================================================================
-- PROPOSED -- NOT APPLIED. Rollback for 20261206190000_logo_import.sql.
-- Run AFTER the `logo-import` function is gone (it fails closed while the table is missing). Objects inside the bucket must be removed
-- through the Storage API first: the bucket row is deleted only when it is empty. The live database has a guard trigger
-- (protect_buckets_delete, function storage.protect_delete) that refuses a direct delete on storage.buckets with 42501 unless the
-- setting storage.allow_delete_query is 'true', so the setting is turned on for this transaction only.
-- ============================================================================
begin;
drop table if exists public.logo_import_log;
alter table public.profiles drop constraint if exists profiles_biz_logo_copy_all_or_none_check;
alter table public.profiles drop constraint if exists profiles_biz_logo_copy_source_check;
alter table public.profiles drop constraint if exists profiles_biz_logo_copy_url_check;
alter table public.profiles
  drop column if exists biz_logo_copy_url,
  drop column if exists biz_logo_copy_source,
  drop column if exists biz_logo_copied_at;
select set_config('storage.allow_delete_query', 'true', true);   -- transaction-local
delete from storage.buckets where id = 'business-logos' and not exists (select 1 from storage.objects where bucket_id = 'business-logos');
commit;
