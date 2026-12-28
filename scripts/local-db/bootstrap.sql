-- Only the private PostgREST process connects as authenticator.
CREATE ROLE authenticator LOGIN NOINHERIT PASSWORD :'password';
CREATE ROLE service_role NOLOGIN BYPASSRLS;
GRANT service_role TO authenticator;
