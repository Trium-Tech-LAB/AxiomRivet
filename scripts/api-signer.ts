// R119: the API's signer (src/lib/api/signer.ts), run as its own process:
//   pnpm api:signer
// Holds AXR_API_JWT_SECRET (the database's signing secret) and AXR_API_SIGNER_KEY (the key the
// application presents), listens on AXR_API_SIGNER_HOST:AXR_API_SIGNER_PORT (127.0.0.1:54330 by
// default; on a server, the internal network only). The web application never holds the secret
// (docs/DEPLOY.md). Prints one line when it starts, never a token, a person or a project.
import { createServer } from "node:http";
import { resolveToken, signerHandler } from "../src/lib/api/signer.ts";
import { supabasePublishableKey, supabaseUrl } from "../src/lib/supabase-config.ts";

const secret = process.env.AXR_API_JWT_SECRET ?? "";
const key = process.env.AXR_API_SIGNER_KEY ?? "";
// Nothing this process starts needs them.
delete process.env.AXR_API_JWT_SECRET;
delete process.env.AXR_API_SIGNER_KEY;
if (secret.length < 32 || key.length < 32) {
  console.log("api-signer: off (AXR_API_JWT_SECRET or AXR_API_SIGNER_KEY is not set)");
  process.exit(0);
}
const host = process.env.AXR_API_SIGNER_HOST ?? "127.0.0.1";
const port = Number(process.env.AXR_API_SIGNER_PORT ?? 54330);

const handle = signerHandler({
  secret,
  key,
  resolve: (token) => resolveToken(supabaseUrl, supabasePublishableKey, token),
});

createServer(async (req, res) => {
  try {
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).length;
      if (size > 4096) {
        res.writeHead(413).end();
        return;
      }
      chunks.push(chunk as Buffer);
    }
    const response = await handle(
      new Request(`http://signer${req.url ?? "/"}`, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: req.method === "POST" ? Buffer.concat(chunks) : undefined,
      }),
    );
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(await response.text());
  } catch {
    res.writeHead(503, { "content-type": "application/json" });
    res.end('{"error":"unavailable"}');
  }
}).listen(port, host, () => console.log(`api-signer: listening on ${host}:${port}`));
