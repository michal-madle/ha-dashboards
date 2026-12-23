import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

// The stamp the bundle writes to the browser console, so it is obvious which build Home Assistant really runs.
const { version } = JSON.parse(readFileSync("package.json", "utf8")) as { version: string };
const commit = (() => {
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "?";
  }
})();

// One ES module with all three cards: dist/ha-dashboards.js.
export default defineConfig({
  define: { __BUILD__: JSON.stringify(`${version} · ${commit}`) },
  build: {
    lib: { entry: "src/index.ts", formats: ["es"], fileName: "ha-dashboards" },
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
  },
});
