-- ============================================================================
-- PROPOSED -- NOT APPLIED. Rollback for 20261227120000_feedback_send_log.sql.
-- Drops the send log (its indexes and grants go with it). Put the previous send-feedback function back first: the limited
-- function answers 503 and sends nothing while this table is missing.
-- ============================================================================
begin;
drop table if exists public.feedback_send_log;
commit;
