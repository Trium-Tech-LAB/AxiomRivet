import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { forgetPreloadedShell } from "./lib/shell-preload";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    // A link preloads its screen on hover or focus; the click that follows within a few seconds
    // shows what the preload read instead of asking the server again (the shell likewise,
    // shell-preload.ts). Any later visit, and router.invalidate() after an action, read afresh.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 10_000,
  });

  // A load that stays on the same address is a refresh (router.invalidate() after an action, a
  // change of language or appearance): it must read the shell again, never a preload of that
  // address made before the change.
  router.subscribe("onBeforeLoad", ({ hrefChanged }) => {
    if (!hrefChanged) forgetPreloadedShell();
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
