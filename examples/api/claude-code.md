# Example: Claude Code in Code Mode

Claude Code's Code Mode (experimental) lets Claude write JavaScript that makes many tool calls in
one step and returns only what it needs. With the command [`axr.ts`](axr.ts), that code can call
the AxiomRivet API many times without each answer passing through Claude's context. Use it on
fabricated data first.

Code Mode needs a recent Claude Code in a terminal, with Claude Opus 5.5, Sonnet 5.5, Haiku 5.5 or
Fable 5.2. It is not available to organisations under zero data retention or the HIPAA
configuration. See [Code Mode](https://code.claude.com/docs/en/code-mode).

1. Create a token on the account screen of your deployment (`/settings/api`). Choose scope `read`,
   and limit it to the project you work on.
2. In the shell that starts Claude Code, set the API's address and the token. Never put them in a
   prompt, a `CLAUDE.md` or a file Claude reads:

   ```bash
   export AXR_API_URL=https://axr.example/api/v1 AXR_TOKEN=axr_...
   CLAUDE_CODE_EXPERIMENTAL_CODE_MODE=1 claude
   ```

3. Tell Claude how to reach the API, for example in the project's `CLAUDE.md`:

   ```text
   The person's AxiomRivet deployment is reachable with
   `pnpm -s exec tsx examples/api/axr.ts <operation> '<json input>'`, which prints JSON.
   The operations and their inputs are in api-client/openapi.json; read docs/API-GUIDE.md,
   section "What to tell the model", and follow it.
   ```

4. Ask a question that takes many calls, for example "List the remarks of project X that have no
   assessment yet, with the passages a search finds for each". The code Claude writes looks like
   this:

   ```javascript
   const axr = async (op, input) =>
     JSON.parse(await $`pnpm -s exec tsx examples/api/axr.ts ${op} ${JSON.stringify(input)}`.text());
   const remarks = [];
   for (let offset = 0; offset !== null; ) {
     const page = await axr("listRemarks", { projectId, offset, limit: 100 });
     remarks.push(...page.items.filter((r) => r.assessment === null));
     offset = page.next_offset;
   }
   const found = await Promise.all(
     remarks.map(async (r) => ({
       remark: r.id,
       passages: (await axr("searchProject", { projectId, q: r.text.slice(0, 200) })).items
         .slice(0, 3)
         .map((h) => ({ fragment_id: h.fragment_id, article: h.article, page: h.page })),
     })),
   );
   found;
   ```

Claude Code's permission rules apply to these commands as to any other: an `ask` rule on
`Bash(pnpm -s exec tsx examples/api/axr.ts *)` shows each call before it runs. The API itself
writes no decision whatever the code does.
