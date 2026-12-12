-- Anonymised reports of what an AxiomRivet server learned to classify, sent by its administrator
-- (site/src/learning.ts, R136): counts, kinds, origins, prompt versions, model names and words of a
-- public trade vocabulary only. No sender address, account, project or document is stored. Rows
-- older than twelve months are deleted by the Worker's daily scheduled run.
CREATE TABLE learning_report (
  id TEXT PRIMARY KEY,
  received_at TEXT NOT NULL,
  app_version TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX learning_report_received_at ON learning_report (received_at);
