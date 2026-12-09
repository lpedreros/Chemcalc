-- ROLLBACK for 20261206220950_logo_import_1mb_bucket.sql (applied 2026-12-06). This rollback is PROPOSED, NOT APPLIED.
-- Sets the bucket limit back to 500,000 bytes. A rollback does not delete objects: a copy already stored that is over 500,000 bytes stays and is still served.
-- If you roll back, also redeploy the previous logo-import function so its limit matches.
update storage.buckets set file_size_limit = 500000 where id = 'business-logos';
