# Security policy

AxiomRivet is a research preview. It handles contract documents and client remarks, which are
usually confidential, so we take reports about it seriously even at this stage.

## Reporting a vulnerability

Please report a vulnerability privately, through GitHub's private vulnerability reporting: the
"Report a vulnerability" button in the repository's Security tab. Do not open a public issue, a
discussion or a pull request about it.

Do not include a real client document, a remark, a screenshot of a real project or any other
confidential content in the report: a fabricated example that reproduces the problem is enough,
and the fixtures in `tests/fixtures/` are a good starting point. Do not send us the contents of a
deployment's database, logs or backups.

A useful report gives:

- the version or commit, and whether the tool ran locally or on a shared server
  ([docs/DEPLOY.md](docs/DEPLOY.md));
- the steps to reproduce, with fabricated data;
- what an attacker gains, and which account or role they need first.

You can expect an acknowledgement within seven days. Please give us a reasonable time to fix the
problem before you disclose it; we will agree a date with you and credit you in the release
notes unless you prefer otherwise.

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
- a secret (service key, JWT secret, LLM key, Qdrant API key, `LLM_SETTINGS_KEY`) reachable from
  the browser or the logs;
- a way to sign in without the second factor on a deployment that requires it;
- a service of the reference deployment listening outside the loopback interface when
  `docs/DEPLOY.md` says it should not, or a check of `axr selftest` that passes while its
  property does not hold.

## Out of scope

- The security of the infrastructure an organisation runs the tool on (its server, network,
  proxy, backups, directory), beyond the defaults this repository ships.
- What the LLM provider an organisation configures does with the excerpts it receives: its
  retention and region are that organisation's choice ([docs/DEPLOY.md](docs/DEPLOY.md), "The LLM
  provider and its retention").
- A wrong, missed or unclear result of a rule or of the model. Those are quality problems, not
  vulnerabilities: report them with the feedback button of the result, inside the deployment.
  Every rule that no practitioner has validated is labelled "not validated, indicative result",
  and a fire safety rule that is not validated shows possible gaps only.
- Vulnerabilities of a dependency that AxiomRivet does not reach; report them upstream. If
  AxiomRivet does reach the vulnerable code, the report is in scope.

## Supported versions

Only the latest release receives security fixes while the project is a research preview. An
upgrade keeps the data of the previous release readable ([docs/DEPLOY.md](docs/DEPLOY.md),
"Upgrade").
