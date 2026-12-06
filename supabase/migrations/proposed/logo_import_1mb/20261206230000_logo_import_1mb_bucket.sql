-- PROPOSED, NOT APPLIED. Written by Forge; Sentinel applies it (apply_migration records its own version, so this file name is a placeholder).
-- Why: the logo copy limit rises from 500,000 to 1,000,000 bytes (real Google Drive and Dropbox logos were over 500 KB).
-- Order: apply this BEFORE the logo-import function is redeployed, because the Storage service refuses an upload over the bucket limit.
-- After applying, Sentinel reads back the bucket row: file_size_limit 1000000, public true, the same four allowed types (PNG, JPEG, GIF, WebP).
-- The public flag and the allowed types are not changed. A single UPDATE is idempotent and needs no transaction wrapper.
update storage.buckets set file_size_limit = 1000000 where id = 'business-logos';
