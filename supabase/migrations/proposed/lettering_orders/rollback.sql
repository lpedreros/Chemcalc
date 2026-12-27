-- ============================================================================
-- PROPOSED -- NOT APPLIED. Rollback for 20261228090000_lettering_orders.sql.
-- Drops the four tables with every order, color and change in them, the database functions and the number sequence.
-- With the tables gone the functions answer 503 and the page sends orders through Formspree.
-- ============================================================================
begin;
drop function if exists public.lettering_save_order(jsonb);
drop function if exists public.lettering_claim(uuid, integer);
drop function if exists public.lettering_take_vinyl(uuid, jsonb);
drop function if exists public.lettering_cancel_order(uuid);
drop function if exists public.lettering_stock(integer, text, text, numeric, numeric, numeric);
drop table if exists public.lettering_orders;
drop table if exists public.lettering_colors;
drop table if exists public.lettering_stock_changes;
drop table if exists public.lettering_settings;
drop sequence if exists public.lettering_number;
commit;
