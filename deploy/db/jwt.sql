-- First start only: token lifetime, as Supabase's self-hosting setup sets it.
\set jwt_exp `echo "$JWT_EXP"`

ALTER DATABASE postgres SET "app.settings.jwt_exp" TO :'jwt_exp';
