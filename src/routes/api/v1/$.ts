import { createFileRoute } from "@tanstack/react-router";
import { handleApi } from "@/lib/api/router.server";
import { anonDb, signerFromEnv } from "@/lib/api/session.server";

// R119: every path under /api/v1 goes to the API's router, which answers 404 while the
// deployment's switch is off (src/lib/api/router.server.ts).
const handle = async ({ request }: { request: Request }) =>
  handleApi(request, {
    enabled: async () => {
      const { data, error } = await anonDb().rpc("api_enabled");
      if (error) throw error;
      return data === true;
    },
    uploadsEnabled: async () => {
      const { data, error } = await anonDb().rpc("upload_api_enabled");
      if (error) throw error;
      return data === true;
    },
    tenderUploadsEnabled: async () => {
      const { data, error } = await anonDb().rpc("tender_upload_api_enabled");
      if (error) throw error;
      return data === true;
    },
    signer: signerFromEnv(),
  });

export const Route = createFileRoute("/api/v1/$")({
  server: {
    handlers: {
      GET: handle,
      POST: handle,
      PUT: handle,
      PATCH: handle,
      DELETE: handle,
      OPTIONS: handle,
      HEAD: handle,
    },
  },
});
