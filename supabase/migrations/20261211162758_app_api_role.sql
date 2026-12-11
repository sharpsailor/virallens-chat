-- The API connects to Postgres directly (Sequelize) as this role instead of `postgres`.
-- It has no table privileges and no BYPASSRLS, so a query that forgets withUser() fails with
-- "permission denied" (fail closed). withUser() does SET LOCAL ROLE authenticated + the caller's
-- claims, which is exactly what PostgREST does, so RLS and auth.uid() behave the same.
create role app_api login noinherit;
grant authenticated to app_api;
-- The password is deliberately not in git. Set it once in the SQL editor:
--   alter role app_api with password '<generate one>';
