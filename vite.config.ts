import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

const RENDER_WORKER = "render-worker.mjs";

/**
 * The drawing zone renderer runs as a separate Node process (src/lib/ocr/zone.ts), found next to
 * the module that spawns it. The bundler does not follow that path, so the server build copies the
 * worker beside every chunk that names it: without it the production server reads no drawing.
 */
function renderWorker(): Plugin {
  return {
    name: "axiomrivet:render-worker",
    applyToEnvironment: (environment) => environment.config.consumer === "server",
    generateBundle(_options, bundle) {
      const source = readFileSync(join(import.meta.dirname, "src/lib/ocr", RENDER_WORKER), "utf8");
      const targets = new Set<string>();
      for (const output of Object.values(bundle))
        if (output.type === "chunk" && output.code.includes(`"./${RENDER_WORKER}"`))
          targets.add(join(dirname(output.fileName), RENDER_WORKER));
      for (const fileName of targets) this.emitFile({ type: "asset", fileName, source });
    },
  };
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  plugins: [tailwindcss(), tanstackStart(), viteReact(), renderWorker()],
});
