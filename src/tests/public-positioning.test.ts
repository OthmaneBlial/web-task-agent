import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

function read(relativePath: string): string {
  return fs.readFileSync(path.join(process.cwd(), relativePath), "utf8");
}

test("public positioning leads with checking the links in a report", () => {
  const readme = read("README.md");
  const homepage = read("docs/index.html");
  const command = "npx --yes github:OthmaneBlial/web-task-agent check report.md";

  assert.match(readme, /GitHub Actions are disabled for this repository/);
  assert.doesNotMatch(readme, /actions\/workflows\//);
  assert.ok(readme.includes(command));
  assert.ok(homepage.includes(command));
  assert.ok(readme.indexOf("result.gif") < readme.indexOf(command), "the result comes before the command");
  assert.match(homepage, /Does the cited page <mark>really say that\?<\/mark>/);
  assert.match(homepage, /href="check\.html"/);
  assert.match(homepage, /href="sample-check\.html"/);
  assert.match(homepage, /href="receipt\.html"/);
  assert.match(homepage, /href="docs\.html#page=getting-started"/);
  assert.match(homepage, /href="verify\.html"/);
  assert.doesNotMatch(homepage, /Long-running research jobs|Management API|Execution Model/);
});

test("homepage states its limits and every page shares one stylesheet", () => {
  const homepage = read("docs/index.html");

  assert.match(homepage, /The claim can still be wrong\./);
  assert.match(homepage, /Never counted as a failure\./);
  assert.match(homepage, /The file check catches changes\. It cannot tell you whether a conclusion is correct\./);
  assert.match(homepage, /aria-label="How it works"/);
  assert.match(read("docs/identity.css"), /@media \(prefers-reduced-motion: reduce\)/);
  for (const page of ["index", "check", "docs", "examples", "challenge", "verify", "study"]) {
    const styles = [...read(`docs/${page}.html`).matchAll(/rel="stylesheet" href="([^"?]+)/g)].map((match) => match[1]);
    assert.equal(styles.at(-1), "identity.css", page);
  }
});

test("published numbers match the saved result", () => {
  const { summary } = JSON.parse(read("examples/check/space-telescopes.result.json")) as { summary: Record<string, number> };
  const homepage = read("docs/index.html");
  assert.ok(homepage.includes(`${summary.found} matched their page, ${summary.partial} matched in part, ${summary.notFound} did not, and ${summary.unreadable} pages couldn’t be read.`));
  assert.ok(read("README.md").includes(`${summary.found} found, ${summary.partial} partial, ${summary.notFound} not found, ${summary.unreadable} unreadable`));
});

test("launch materials identify v0.5.1 and record the delivered roadmap", () => {
  const launch = read("LAUNCH.md");
  const changelog = read("CHANGELOG.md");

  assert.match(launch, /^# Launch kit — Web Task Agent v0\.5\.1/m);
  assert.match(launch, /receipt verify/);
  assert.match(launch, /60-second tamper challenge/);
  assert.match(launch, /does not prove that a source, claim, or decision is true/);
  assert.doesNotMatch(launch, /v0\.4\.0/);
  assert.match(changelog, /Completed the previous P0–P4 productization roadmap/);
});

test("public surfaces stay inside web-task-agent instead of retired auxiliary repositories", () => {
  const trackedFiles = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter(Boolean)
    .filter((relativePath) => fs.lstatSync(path.join(process.cwd(), relativePath), { throwIfNoEntry: false })?.isFile());

  const forbiddenRepositoryReference = /decision-receipt-(?:action|demo)/i;
  for (const relativePath of trackedFiles) {
    const contents = fs.readFileSync(path.join(process.cwd(), relativePath));
    if (contents.includes(0)) continue;
    assert.doesNotMatch(contents.toString("utf8"), forbiddenRepositoryReference, relativePath);
  }
});
