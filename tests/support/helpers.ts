// Helpers of the browser tests.
import type { Locator, Page } from "@playwright/test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

interface AxeNode {
  target: string[];
  any: Array<{ data?: unknown }>;
}
interface Axe {
  run(root: Document, options: unknown): Promise<{ violations: Array<{ id: string; nodes: AxeNode[] }> }>;
}

/**
 * Violations of axe-core in the page as it is, as short texts (empty = none): open the popups and states to check first
 * and let animations finish. `skip`: ids of the axe rules to switch off.
 */
export async function axeViolations(page: Page, skip: string[] = []): Promise<string[]> {
  await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
  return page.evaluate(async (off) => {
    const rules = Object.fromEntries(off.map((id) => [id, { enabled: false }]));
    const { axe } = window as unknown as { axe: Axe };
    const result = await axe.run(document, { resultTypes: ["violations"], rules });
    return result.violations.map(
      (violation) => `${violation.id}: ${violation.nodes.map((node) => `${node.target.join(" > ")} ${JSON.stringify(node.any[0]?.data ?? {})}`).join(" | ")}`,
    );
  }, skip);
}

/**
 * The lines of a text from parts (src/core/joined.ts) as they are on screen: parts on one line are joined by „ · “, a new
 * line is a new item. Without a joined text, the visible text as one item.
 */
export function joinedLines(locator: Locator): Promise<string[]> {
  return locator.evaluate((element) => {
    const el = element.classList.contains("joined") ? element : element.querySelector(".joined");
    const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
    if (!el) return [tidy((element as HTMLElement).innerText)];
    const lines: Array<{ top: number; text: string }> = [];
    for (const part of el.querySelectorAll<HTMLElement>(":scope > .joined-part")) {
      const top = Math.round(part.getBoundingClientRect().top);
      const last = lines[lines.length - 1];
      if (last && Math.abs(last.top - top) <= 1) last.text += ` · ${tidy(part.innerText)}`;
      else lines.push({ top, text: tidy(part.innerText) });
    }
    return lines.map((line) => line.text);
  });
}
