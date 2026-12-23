import { test as base } from "@playwright/test";
import type { Page } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";

export { expect } from "@playwright/test";
export type { CDPSession, Locator, Page } from "@playwright/test";

type Coverage = Awaited<ReturnType<Page["coverage"]["stopJSCoverage"]>>;

/**
 * `test` of the card specs. With CARD_COVERAGE (npm run coverage) every test also records the JavaScript coverage of the
 * bundle (V8, Chromium only) to coverage/raw/. Chromium reports the current page only, so it is taken before each `goto`.
 */
export const test = base.extend<{ collectCoverage: void }>({
  collectCoverage: [
    async ({ page, browserName }, use, testInfo) => {
      if (!process.env.CARD_COVERAGE || browserName !== "chromium") {
        await use();
        return;
      }
      const options = { resetOnNavigation: false };
      const entries: Coverage = [];
      const take = async () => {
        const all = await page.coverage.stopJSCoverage();
        entries.push(...all.filter((entry) => entry.url.endsWith("/ha-dashboards.js")));
      };
      await page.coverage.startJSCoverage(options);
      const goto = page.goto.bind(page);
      page.goto = async (...args) => {
        await take();
        await page.coverage.startJSCoverage(options);
        return goto(...args);
      };
      await use();
      await take();
      await mkdir("coverage/raw", { recursive: true });
      await writeFile(`coverage/raw/${testInfo.testId}.json`, JSON.stringify({ title: testInfo.titlePath.slice(1).join(" › "), entries }));
    },
    { auto: true },
  ],
});
