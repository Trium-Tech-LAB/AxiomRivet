-- Quote requests left on the site's form (site/src/quote.ts): installation, configuration,
-- training or a pilot project. Read by the maintainer on /admin/quotes/. The sender's IP address is
-- used only by the rate limit and never written. Rows older than twelve months are deleted by the
-- Worker's daily scheduled run; the maintainer deletes one on request.
CREATE TABLE quote_request (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,
  locale TEXT NOT NULL CHECK (locale IN ('fr', 'en')),
  name TEXT NOT NULL,
  company TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  services TEXT NOT NULL,
  trades TEXT NOT NULL DEFAULT '',
  team_size TEXT NOT NULL,
  hosting TEXT NOT NULL,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'contacted', 'closed', 'dismissed'))
);
CREATE INDEX quote_request_received_at ON quote_request (received_at);
