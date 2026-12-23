// npm run coverage: the card tests in Chromium with the coverage of the bundle mapped back to src/*.ts. Builds to
// coverage/build (dist/ stays untouched), prints a table per file and writes coverage/report/coverage-final.json.
import { execFileSync } from "node:child_process";
import { readdir, readFile, rm } from "node:fs/promises";
import { CoverageReport } from "monocart-coverage-reports";

await rm("coverage", { recursive: true, force: true });
execFileSync("npx", ["vite", "build", "--sourcemap", "inline", "--outDir", "coverage/build", "--emptyOutDir"], { stdio: "inherit" });
try {
  execFileSync("npx", ["playwright", "test", ...["klima", "energie", "dum"].map((card) => `--project=${card}-chromium`), ...process.argv.slice(2)], {
    stdio: "inherit",
    env: { ...process.env, CARD_COVERAGE: "1", CARD_BUNDLE: "coverage/build/ha-dashboards.js" },
  });
} catch {
  process.exitCode = 1;
}
const report = new CoverageReport({
  name: "ha-dashboards",
  outputDir: "coverage/report",
  reports: ["console-details", "json-summary", "json"],
  sourceFilter: (path) => path.includes("src/"),
});
for (const file of await readdir("coverage/raw")) {
  const { entries } = JSON.parse(await readFile(`coverage/raw/${file}`, "utf8"));
  // A test that never opens a card page (the check of the example YAML) has nothing to add.
  if (entries.length > 0) await report.add(entries);
}
await report.generate();
