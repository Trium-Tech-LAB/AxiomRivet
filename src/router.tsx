import { createRouter as createTanStackRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createTanStackRouter({
    routeTree,
    scrollRestoration: true,
    // A link preloads its screen on hover or focus; the click that follows within a few seconds
    // shows what the preload read instead of asking the server again (the shell likewise,
    // __root.tsx). Any later visit, and router.invalidate() after an action, read afresh.
    defaultPreload: "intent",
    defaultPreloadStaleTime: 10_000,
  });

  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
