SELECT
  e.extname AS extension_name,
  n.nspname AS extension_schema,
  e.extversion AS extension_version
FROM pg_catalog.pg_extension e
JOIN pg_catalog.pg_namespace n
  ON n.oid = e.extnamespace
WHERE e.extname = 'pgcrypto';
