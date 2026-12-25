#!/bin/sh
# Invoked once by the PostgreSQL entrypoint on a new, empty volume.
set -eu
psql --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set ON_ERROR_STOP=on <<'SQL'
\getenv app_password FIT_APP_PASSWORD
CREATE ROLE fitapp LOGIN PASSWORD :'app_password' NOSUPERUSER NOCREATEDB NOCREATEROLE;
GRANT CONNECT, CREATE ON DATABASE fit3 TO fitapp;
SQL
