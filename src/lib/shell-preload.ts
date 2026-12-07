import type { Shell } from "./shell";

/**
 * In the browser, the shell a link's preload asked for (on hover or focus), kept for the click
 * that follows so that it does not ask again: used once, only for the same address and for a few
 * seconds, like the preloaded data of the screen itself (router.tsx). Any load of the address
 * already on screen forgets it (router.invalidate() after an action, a change of language or
 * appearance), so a change always reads the shell again. Never used on the server, where this
 * module outlives the request.
 */
const REUSE_MS = 10_000;
let preloaded: { href: string; at: number; shell: Promise<Shell> } | undefined;

export function preloadShell(href: string, ask: () => Promise<Shell>): Promise<Shell> {
  const shell = ask();
  preloaded = { href, at: Date.now(), shell };
  return shell;
}

export function takeShell(href: string, ask: () => Promise<Shell>): Promise<Shell> {
  const reuse =
    preloaded?.href === href && Date.now() - preloaded.at < REUSE_MS
      ? preloaded.shell.catch(ask)
      : undefined;
  preloaded = undefined;
  return reuse ?? ask();
}

export function forgetPreloadedShell() {
  preloaded = undefined;
}
