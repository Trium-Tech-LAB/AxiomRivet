// R122 example: a command for code that a model runs, such as Claude Code in Code Mode
// (examples/api/claude-code.md). One operation of the API per call, its answer as JSON on stdout:
//
//   pnpm -s exec tsx examples/api/axr.ts searchProject '{"projectId":"...","q":"air neuf"}'
//
// The token comes from the environment (AXR_TOKEN), never from the command line, so it stays out
// of the code the model writes and of the shell history.
import { ApiError, axiomrivet, OPERATIONS } from "../../api-client/client";

export async function main(
  args: string[],
  env: Record<string, string | undefined>,
  send: typeof fetch = fetch,
): Promise<{ code: number; out: string }> {
  const [operation, json = "{}"] = args;
  if (!operation || !(operation in OPERATIONS))
    return { code: 2, out: `usage: axr <${Object.keys(OPERATIONS).join("|")}> '<json input>'` };
  if (!env.AXR_API_URL || !env.AXR_TOKEN)
    return { code: 2, out: "set AXR_API_URL and AXR_TOKEN in the environment" };
  let input: unknown;
  try {
    input = JSON.parse(json);
  } catch {
    return { code: 2, out: "the input is not JSON" };
  }
  const client = axiomrivet({ baseUrl: env.AXR_API_URL, token: env.AXR_TOKEN, fetch: send });
  try {
    const call = client[operation as keyof typeof OPERATIONS] as (a: unknown) => Promise<unknown>;
    return { code: 0, out: JSON.stringify(await call(input)) };
  } catch (error) {
    if (error instanceof ApiError)
      return { code: 1, out: JSON.stringify({ status: error.status, error: error.code }) };
    throw error;
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const { code, out } = await main(process.argv.slice(2), process.env);
  console.log(out);
  process.exit(code);
}
