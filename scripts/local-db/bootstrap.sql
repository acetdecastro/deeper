-- Only the private PostgREST process connects as authenticator.
CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD :'password';
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT service_role TO authenticator;
GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE ON ALL TABLES IN SCHEMA public TO service_role;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO service_role;
