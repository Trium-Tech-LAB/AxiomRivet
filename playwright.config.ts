import { defineConfig, devices } from "@playwright/test";

// E2E_BASE_URL runs the demonstrator against a deployed server (docs/DEPLOY.md, Verification)
// instead of `pnpm dev`. Its certificate comes from the server's private authority, so HTTPS
// errors are ignored for that run only.
const remote = process.env.E2E_BASE_URL;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: false,
  workers: 1,
  // On a CI runner a test that fails is run once more and, if it then passes, reported as flaky
  // (a local auth server reset a connection in the first GitHub run). Never locally.
  retries: process.env.CI ? 1 : 0,
  use: {
    baseURL: remote ?? "http://localhost:3000",
    ignoreHTTPSErrors: remote !== undefined,
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: remote
    ? undefined
    : {
        command: "pnpm dev",
        url: "http://localhost:3000",
        reuseExistingServer: true,
        // The journey runs on the deterministic stand-in: no key, no provider call. The public
        // page shows its video block when a video is named; no file is needed, since nothing
        // loads before play (landing.spec.ts).
        env: {
          LLM_PROVIDER: "simulated",
          AXR_PRESENTATION_VIDEO: "/media/presentation-test.mp4",
          // The suite's accounts open on the complete interface; simple.spec.ts switches.
          AXR_DEFAULT_INTERFACE: "full",
          // Guided tours are offered only to a person who turns the offers on (tour.spec.ts), so
          // that no offer covers a control another test clicks.
          AXR_TOUR_OFFERS: "off",
        },
        timeout: 300_000,
      },
});
