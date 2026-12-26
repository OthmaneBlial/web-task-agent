// Bundles the CLI's own matcher and renderer for docs/check.html, and renders the saved sample result.
import { build } from "esbuild";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

const root = process.cwd();
await build({
  entryPoints: [path.join(root, "src", "check", "playground.ts")],
  outfile: path.join(root, "docs", "assets", "report-checker.js"),
  bundle: true,
  format: "iife",
  globalName: "ReportChecker",
  platform: "browser",
  target: ["es2022"],
  minify: true,
  legalComments: "none",
  sourcemap: false,
  banner: { js: "/* web-task-agent check: the CLI's matcher and renderer, bundled for local use in the browser. */" }
});
const { renderHtml, ROWS_CSS } = createRequire(path.join(root, "package.json"))("./dist/check/render-html.js");
fs.writeFileSync(path.join(root, "docs", "assets", "report-rows.css"), `/* Generated from src/check/render-html.ts */${ROWS_CSS}`);
const result = JSON.parse(fs.readFileSync(path.join(root, "examples", "check", "space-telescopes.result.json"), "utf8"));
fs.writeFileSync(path.join(root, "docs", "sample-check.html"), renderHtml(result));
console.log("Built the report check playground and sample result.");
