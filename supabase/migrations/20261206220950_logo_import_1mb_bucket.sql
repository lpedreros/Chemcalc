-- APPLIED on 2026-12-06 as version 20261206220950 (Sentinel, after review); the statement below is unchanged from what was proposed. Project rnrzjlfpwxzomupnxikt (shared by testing.chemcalc.co and chemcalc.co).
-- Why: the logo copy limit rises from 500,000 to 1,000,000 bytes (real Google Drive and Dropbox logos were over 500 KB).
-- Order: apply this BEFORE the logo-import function is redeployed, because the Storage service refuses an upload over the bucket limit.
-- After applying, Sentinel reads back the bucket row: file_size_limit 1000000, public true, the same four allowed types (PNG, JPEG, GIF, WebP).
-- The public flag and the allowed types are not changed. A single UPDATE is idempotent and needs no transaction wrapper.
update storage.buckets set file_size_limit = 1000000 where id = 'business-logos';
