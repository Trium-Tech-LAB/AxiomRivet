# Pushing a folder with an agent on the computer (R128)

The push client `axiomrivet-push` (`api-client/push.ts`) moves the bytes. A model on the person's
computer, local or an agent such as Claude Code, may help by writing the **manifest**: the list of
files to send, with hints if it wishes. The split is deliberate:

- the model reads the folder's listing and, if the person lets it, the files' contents; a model
  that calls a hosted provider sends what it reads to that provider, a local model sends nothing;
- the client alone reads the bytes, computes each SHA-256 and sends the parts; a manifest holds
  paths and hints only, never sizes, hashes or the token, and the client refuses anything else;
- the server treats every hint as an untrusted proposal: it classifies each file by its own rules
  and model, and **the person confirms every file on the import screen**.

## What to tell the agent

> Write `manifest.json` for the folder `<folder>`: `{"files": [{"path": "...", "hint": {...}}]}`,
> one entry per document to send, paths relative to the folder with `/`. Leave out drafts,
> duplicates you are sure of and personal files. A hint is optional: `kind` (for example `cctp`,
> `drawing`, `datasheet`), `work_package` (a lot code), `note` (one short line). Do not read or
> write the token. Then run:
>
> `pnpm -s axiomrivet-push --server <server> --project <project id> --manifest manifest.json --root <folder>`
>
> and report the counts it prints, and every line "not on the import screen".

Without `--yes` the client asks the person before sending anything; an agent that runs it for a
person passes `--yes` only when the person said so. Run the same command again after an
interruption: the server resumes the batch and only missing parts are sent.

## Example manifest

```json
{
  "files": [
    { "path": "DCE/CCTP lot 04.pdf", "hint": { "kind": "cctp", "work_package": "04" } },
    { "path": "DCE/Plans/Plan R+1.pdf", "hint": { "kind": "drawing" } },
    { "path": "DCE/Notice CTA.pdf" }
  ]
}
```

The token is read from `AXR_TOKEN` or the system keychain (`axiomrivet-push --help`), never from
the manifest or the command line. The token needs the scope `upload`, which a person creates on
the API tokens screen while the server's administrator keeps uploads on.
