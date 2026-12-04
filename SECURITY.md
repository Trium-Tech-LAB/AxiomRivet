# Security policy

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub's private vulnerability reporting: the
"Report a vulnerability" button in the repository's Security tab. Do not open a public issue, and
do not include a real client document or any confidential content in the report: a fabricated
example that reproduces the problem is enough.

You can expect an acknowledgement within seven days. Please give us a reasonable time to fix the
problem before you disclose it.

## Scope

In particular, we want to hear about:

- a way for an account to read or change data outside its project, work package or party
  (row-level security, functions, storage, search);
- a way to obtain a `satisfied` or `violated` check result, or a `validated` status, without the
  human validations the tool requires;
- a citation shown as valid that is not an exact passage of the project's documents;
- text in a document or a remark that changes what the tool does (documents are data, not
  instructions);
- the rule engine or the Lean checker reaching the network or files outside their work
  directory, or running unconfined;
- a way to rewrite the audit trail without `pnpm audit:verify` detecting it against its anchors;
- a secret (service key, JWT secret, LLM key, Qdrant API key) reachable from the browser or the
  logs.

## Supported versions

Only the latest release receives security fixes while the project is a research preview.
