import { defineConfig, devices } from "@playwright/test";

// The core (controls, shared popups) is tested on TypeScript sources served by Vite, the cards on the built bundle.
// Projects are <part>-<browser>: `npx playwright test --project=klima-chromium`. WebKit (close to Safari and the Home
// Assistant app on iPhone) runs with PW_WEBKIT=1.
const CARDS_PORT = Number(process.env.CARD_PORT ?? 4174);
const CORE_PORT = CARDS_PORT + 1;
const viewport = { width: 393, height: 852 }; // iPhone 14 Pro
const browsers = { chromium: devices["Desktop Chrome"], ...(process.env.PW_WEBKIT ? { webkit: devices["Desktop Safari"] } : {}) };
const reuseExistingServer = !process.env.CI && !process.env.CARD_BUNDLE;

export default defineConfig({
  fullyParallel: true,
  timeout: 60_000, // the long step tests need more than 30 s in WebKit on GitHub
  reporter: [["list"]],
  projects: Object.entries(browsers).flatMap(([browser, device]) => [
    {
      name: `core-${browser}`,
      testDir: "tests/core",
      testMatch: "*.spec.ts",
      use: { ...device, viewport, locale: "en-GB", baseURL: `http://127.0.0.1:${CORE_PORT}` },
    },
    ...["klima", "energie", "dum"].map((card) => ({
      name: `${card}-${browser}`,
      testDir: `tests/${card}`,
      use: { ...device, viewport, locale: "cs-CZ", timezoneId: "Europe/Prague", baseURL: `http://127.0.0.1:${CARDS_PORT}` },
    })),
  ]),
  webServer: [
    { command: "node tests/support/server.mjs", url: `http://127.0.0.1:${CARDS_PORT}/tests/klima/harness.html`, reuseExistingServer, env: { ...process.env, PORT: String(CARDS_PORT) } as Record<string, string> },
    { command: `npx vite --port ${CORE_PORT} --strictPort --host 127.0.0.1`, url: `http://127.0.0.1:${CORE_PORT}/tests/core/harness.html`, reuseExistingServer },
  ],
});
