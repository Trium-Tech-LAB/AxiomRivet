-- Bug reports sent by AxiomRivet servers after their administrator reviewed them (site/src/reports.ts).
-- No sender address, account, project or document is stored. Rows older than twelve months are
-- deleted by the Worker's daily scheduled run.
CREATE TABLE report (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,
  app_version TEXT NOT NULL,
  screen TEXT NOT NULL,
  action TEXT NOT NULL DEFAULT '',
  comment TEXT NOT NULL,
  locale TEXT CHECK (locale IN ('fr', 'en')),
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'read', 'issue_opened', 'dismissed'))
);
CREATE INDEX report_received_at ON report (received_at);
