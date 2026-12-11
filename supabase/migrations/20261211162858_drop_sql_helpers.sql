-- Delete and version-swap logic now lives in the API (Sequelize, one transaction), so the SQL copies would just drift.
drop function if exists delete_document(uuid);
drop function if exists replace_old_versions(uuid);
