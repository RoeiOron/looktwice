// Bundles each extension entry point into dist/ and copies static files.
import { build, context } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

const watch = process.argv.includes("--watch");
const out = "dist";

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const [src, dest] of [
  ["src/manifest.json", "manifest.json"],
  ["src/icons", "icons"],
  ["src/shared/tokens.css", "tokens.css"],
  ["src/popup/popup.html", "popup.html"],
  ["src/popup/popup.css", "popup.css"],
  ["src/warning/warning.html", "warning.html"],
  ["src/warning/warning.css", "warning.css"],
]) {
  cpSync(src, `${out}/${dest}`, { recursive: true });
}

const options = {
  entryPoints: {
    content: "src/content/content.ts",
    warning: "src/warning/warning.ts",
    popup: "src/popup/popup.ts",
    "service-worker": "src/background/service-worker.ts",
  },
  outdir: out,
  bundle: true,
  format: "iife", // content scripts can't be ES modules; keep one format everywhere
  target: "chrome114",
  sourcemap: watch ? "inline" : false,
  minify: !watch,
  logLevel: "info",
};

if (watch) {
  await (await context(options)).watch();
} else {
  await build(options);
}
