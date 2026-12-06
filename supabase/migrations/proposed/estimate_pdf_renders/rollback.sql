-- ============================================================================
-- PROPOSED -- NOT APPLIED. Rollback for 20261205120000_estimate_pdf_renders.sql.
-- Drops the render log (its indexes and grants go with it). Deploy the old trello flow, or no estimate-pdf function, first:
-- `estimate-pdf` fails closed (503 db_unavailable, nothing rendered) while this table is missing.
-- ============================================================================
begin;
drop table if exists public.estimate_pdf_renders;
commit;
