#!/usr/bin/env node
import "dotenv/config";

import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Command as CommanderCommand } from "commander" with { "resolution-mode": "import" };

const { Command } = createRequire(__filename)("commander") as {
  Command: new () => CommanderCommand;
};

import { requestAgentJobControl, resumeAgentJob, rerunAgentJob } from "./lib/job-operations";
import {
  controlQueuedJob,
  enqueueQueuedAgentJob,
  getQueuedJob,
  getQueuedJobSummary,
  listQueuedJobs
} from "./lib/job-queue";
import {
  getStoredJobDetail,
  listRecoverableJobs,
  listJobRunEvents,
  listStoredJobs,
  maintainJobStore,
  backupJobStore,
  restoreJobStore
} from "./lib/job-store";
import { normalizeCliArgv } from "./lib/cli-argv";
import { formatCliErrorMessage } from "./lib/cli-error";
import { ensureLlmRuntimeEnvironment } from "./lib/runtime-env";
import { inspectCdpBackend } from "./lib/cdp";
import {
  formatQueuedJobDebugLines,
  formatStoredJobDebugLines
} from "./lib/debug-format";
import type { CheckResult } from "./check/run";
import { formatStoredJobRecoveryReportLines } from "./lib/recovery-report";
import { formatStoredJobPerformanceBudgetLines } from "./lib/performance-budget";
import { evaluateProductionHardeningGate, formatProductionHardeningGateLines } from "./lib/hardening-gate";
import { formatStoredJobRuntimeSummary } from "./lib/runtime-summary";
import { maintainPromptTraceRetention } from "./lib/prompt-trace";
import { logStructured } from "./lib/local-logging";
import { assessStorageHealth } from "./lib/storage-validation";
import { validateDecisionReceiptAdapterResult } from "./lib/adapter-contract";
import { readBoundedTextFileSync } from "./lib/bounded-file";
import { createAdapterScaffold } from "./lib/adapter-scaffold";
import {
  compareDecisionReceipts,
  importExternalDecisionResult,
  renderDecisionReceiptComparison,
  signReceiptDirectory,
  verifyReceiptDirectory
} from "./lib/receipt";
import {
  buildJobExportData,
  compareJobExports,
  renderJobComparison,
  renderJobExport,
  type JobExportFormat
} from "./lib/job-export";
import {
  createManagementServer,
  formatManagementServerUrl,
  requireLoopbackManagementHost
} from "./server/management-server";
import { AgentRunnerTask } from "./tasks/agent-runner";
import { GitHubScannerTask } from "./tasks/github-scanner";
import { PlayStoreAnalyzerTask } from "./tasks/playstore-analyzer";
import { QueueWorkerTask } from "./tasks/queue-worker";
import { listDemoFixtures, writeDemoPackage } from "./demos";
import { DECISION_PACKS, getDecisionPack, renderDecisionPackPlan } from "./packs";
import {
  buildWorkflowRunOptions,
  getWorkflowTemplate,
  getWorkflowPreset,
  listWorkflowTemplates
} from "./workflows";
import { writeWorkflowProposalScaffold } from "./workflows/scaffold";
import {
  formatWorkflowProposalValidation,
  validateWorkflowProposalFile
} from "./workflows/proposal-validation";

function parsePositiveInteger(value: string, label: string): number {
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new Error(`${label} must be a positive integer`);
  }
  return parsed;
}

const MAX_TIMER_DELAY_MS = 2_147_483_647;
const MAX_WORKER_POLL_SECONDS = Math.floor(MAX_TIMER_DELAY_MS / 1000);

function parseWorkerPollIntervalSeconds(value: string): number {
  const seconds = parsePositiveInteger(value, "poll-interval-seconds");
  if (seconds > MAX_WORKER_POLL_SECONDS) {
    throw new Error(`poll-interval-seconds must not exceed ${MAX_WORKER_POLL_SECONDS}`);
  }
  return seconds;
}

function parseDurationMinutes(value: string, label: string): number {
  const normalized = value.trim().toLowerCase();
  const match = normalized.match(
    /^(\d+(?:\.\d+)?)\s*(m|min|mins|minute|minutes|h|hr|hrs|hour|hours)?$/
  );

  if (!match) {
    throw new Error(
      `${label} must look like 30m, 30 minutes, 1h, or 2 hours`
    );
  }

  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(`${label} must be greater than 0`);
  }

  const unit = match[2] ?? "minutes";
  const minutes =
    unit.startsWith("h") ? Math.round(amount * 60) : Math.round(amount);

  if (!Number.isInteger(minutes) || minutes <= 0) {
    throw new Error(`${label} must resolve to at least 1 minute`);
  }

  return minutes;
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function parseJobExportFormat(value: string, allowed: readonly JobExportFormat[]): JobExportFormat {
  const normalized = value.trim().toLowerCase() as JobExportFormat;
  if (!allowed.includes(normalized)) {
    throw new Error(`format must be one of: ${allowed.join(", ")}`);
  }
  return normalized;
}

function exportExtension(format: JobExportFormat): string {
  return format === "markdown" ? "md" : format;
}

function writeLocalOutput(outputPath: string, content: string, force: boolean): void {
  fs.mkdirSync(path.dirname(outputPath), { recursive: true, mode: 0o700 });
  try {
    const stats = fs.lstatSync(outputPath);
    if (stats.isSymbolicLink() || !stats.isFile() || stats.nlink > 1) {
      throw new Error(`refusing unsafe output file: ${outputPath}`);
    }
    if (!force) throw new Error(`refusing to overwrite ${outputPath}; pass --force to replace it.`);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }

  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    (fs.constants.O_NOFOLLOW ?? 0) |
    (fs.constants.O_NONBLOCK ?? 0) |
    (force ? 0 : fs.constants.O_EXCL);
  let descriptor: number;
  try {
    descriptor = fs.openSync(outputPath, flags, 0o600);
  } catch (error) {
    if (!force && (error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`refusing to overwrite ${outputPath}; pass --force to replace it.`);
    }
    throw error;
  }
  try {
    const stats = fs.fstatSync(descriptor);
    if (!stats.isFile() || stats.nlink > 1) throw new Error(`refusing unsafe output file: ${outputPath}`);
    if (force && process.platform !== "win32") fs.fchmodSync(descriptor, 0o600);
    if (force) fs.ftruncateSync(descriptor, 0);
    fs.writeFileSync(descriptor, content, "utf8");
  } finally {
    fs.closeSync(descriptor);
  }
}

function writeLocalExport(input: {
  outputPath: string;
  content: string;
  force: boolean;
  dryRun: boolean;
  summary: string[];
}): void {
  if (input.dryRun) {
    console.log("Export preview (no file written, no network request):");
    for (const line of input.summary) {
      console.log(`  ${line}`);
    }
    console.log(`  Destination: ${input.outputPath}`);
    return;
  }
  writeLocalOutput(input.outputPath, input.content, input.force);
  console.log(`Local export written: ${input.outputPath}`);
}

interface CheckCommandOptions {
  html?: string;
  json?: string | true;
  markdown?: string;
  receipt?: string;
  failOn?: string;
  page: string[];
  browser?: boolean;
  force?: boolean;
}

async function runCheckCommand(input: string, options: CheckCommandOptions): Promise<void> {
  const [{ checkReport, parseSavedPages }, text] = await Promise.all([import("./check/run.js"), import("./check/render-text.js")]);
  if (options.failOn !== undefined && options.failOn !== "not-found" && options.failOn !== "partial") {
    throw new Error("--fail-on accepts not-found or partial");
  }
  const force = Boolean(options.force);
  const outputs = [options.html, typeof options.json === "string" ? options.json : undefined, options.markdown].flatMap((file) => file ? [path.resolve(file)] : []);
  // Refuse before the network work, not after it.
  for (const file of outputs) if (!force && fs.existsSync(file)) throw new Error(`refusing to overwrite ${file}; pass --force to replace it.`);

  let markdown: string;
  if (input === "-") {
    if (process.stdin.isTTY) throw new Error("nothing on stdin. Pipe a report in, or pass a file name.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += (chunk as Buffer).length;
      if (size > 2 * 1024 * 1024) throw new Error("report exceeds the 2 MB limit");
      chunks.push(chunk as Buffer);
    }
    markdown = Buffer.concat(chunks).toString("utf8");
  } else {
    const file = path.resolve(input);
    if (!fs.existsSync(file)) throw new Error(`report file does not exist: ${file}`);
    markdown = readBoundedTextFileSync(file, "report");
  }

  const quiet = options.json === true;
  const style = { color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR, width: Math.min(process.stdout.columns ?? 100, 110) };
  const showProgress = !quiet && Boolean(process.stderr.isTTY);
  const clearProgress = () => { if (showProgress) process.stderr.write("\r\u001B[K"); };
  const result: CheckResult = await checkReport(markdown, {
    name: input === "-" ? "stdin" : path.basename(input),
    savedPages: parseSavedPages(options.page),
    browser: Boolean(options.browser),
    onClaim: (claim) => {
      if (quiet) return;
      clearProgress();
      console.log(text.renderClaim(claim, style));
    },
    onProgress: (done, total) => { if (showProgress && done < total) process.stderr.write(`\r\u001B[KReading cited pages: ${done}/${total}`); }
  });
  clearProgress();

  if (quiet) console.log(JSON.stringify(result, null, 2));
  else console.log(text.renderSummary(result));
  const note = quiet ? console.error : console.log;
  if (options.html) {
    const { renderHtml } = await import("./check/render-html.js");
    writeLocalOutput(path.resolve(options.html), renderHtml(result), force);
    note(`Side-by-side page: ${path.resolve(options.html)}`);
  }
  if (typeof options.json === "string") {
    writeLocalOutput(path.resolve(options.json), `${JSON.stringify(result, null, 2)}\n`, force);
    note(`JSON: ${path.resolve(options.json)}`);
  }
  if (options.markdown) {
    writeLocalOutput(path.resolve(options.markdown), text.renderMarkdown(result), force);
    note(`Markdown summary: ${path.resolve(options.markdown)}`);
  }
  if (options.receipt) {
    const { checkToReceiptInput } = await import("./check/to-receipt.js");
    const outputDir = path.resolve(options.receipt);
    importExternalDecisionResult({ result: checkToReceiptInput(result), outputDir, force });
    const verification = verifyReceiptDirectory(outputDir);
    if (!verification.valid) throw new Error(`the receipt failed validation: ${verification.errors.join("; ")}`);
    note(`Decision Receipt: ${outputDir}`);
  }
  const failed = options.failOn === undefined ? 0 : result.summary.notFound + (options.failOn === "partial" ? result.summary.partial : 0);
  if (failed > 0) process.exitCode = 2;
}

async function main(): Promise<void> {
  const program = new Command();

  program
    .name("web-task-agent")
    .description(
      "Local-first long-running web research using Lightpanda, CDP, SQLite, queue workers, and evidence-backed workflow packages"
    )
    .showHelpAfterError();

  program.addHelpText(
    "beforeAll",
    `
Common commands:
  web-task-agent check report.md --html report-check.html
  web-task-agent demo list
  web-task-agent demo export browser-agent-landscape
  web-task-agent workflow list
  web-task-agent workflow run <template> --topic <text>
  web-task-agent agent run <instruction>
  web-task-agent queue list
  web-task-agent job logs <job-id> --limit 100

Use "web-task-agent <command> --help" for the full option list.
`
  );

  program
    .command("check <report>")
    .description("Open every link a Markdown report cites and show whether the page contains its quotes, numbers, dates and names. Use - to read stdin")
    .option("--html <file>", "Write one shareable page with the report beside the source passages")
    .option("--json [file]", "Write the full result as JSON, to stdout when no file is given")
    .option("--markdown <file>", "Write a short Markdown summary, for example for a pull request")
    .option("--receipt <directory>", "Write a Decision Receipt, to compare with a later check")
    .option("--fail-on <verdict>", "Exit with code 2 on: not-found, or partial (which includes not-found)")
    .option("--page <url=file>", "Use a page you saved yourself; repeat for more", (value: string, all: string[]) => [...all, value], [] as string[])
    .option("--browser", "Read pages that need JavaScript in the browser on the local debugging port")
    .option("--force", "Replace existing output files")
    .action(async (report, options) => runCheckCommand(String(report), options));

  const mcp = program
    .command("mcp")
    .description("Expose bounded Decision Receipt operations to a local MCP host");

  mcp
    .command("serve")
    .description("Run the offline Decision Receipt MCP server over STDIO")
    .action(async () => {
      await import("./mcp/server.js");
    });

  const demo = program
    .command("demo")
    .description("Inspect deterministic, source-linked package demos without an API key or browser session");

  demo
    .command("list")
    .description("List bundled deterministic demo packages")
    .action(() => {
      const fixtures = listDemoFixtures();
      console.log(`Available demos: ${fixtures.length}`);
      for (const fixture of fixtures) {
        console.log(`- ${fixture.id}: ${fixture.title}`);
        console.log(`  ${fixture.description}`);
      }
    });

  demo
    .command("export <id>")
    .description("Write a deterministic demo package without calling an LLM or browser")
    .option("--output <path>", "Destination directory for the package")
    .option("--force", "Replace files in an existing destination")
    .action((id, options) => {
      const destination = options.output
        ? path.resolve(String(options.output))
        : path.join(process.cwd(), "reports", "demos", String(id));
      const written = writeDemoPackage({
        id: String(id),
        outputDir: destination,
        force: Boolean(options.force)
      });
      console.log("Demo package exported.");
      console.log(`Package: ${written.outputDir}`);
      console.log(`Brief: ${written.workflowBriefPath}`);
      console.log(`Receipt: ${written.receiptPath}`);
      console.log(`Report: ${written.reportPath}`);
      console.log(`Sources: ${written.sourcesPath}`);
    });

  const receipt = program
    .command("receipt")
    .description("Inspect and verify a portable decision receipt");

  const receiptAdapter = receipt
    .command("adapter")
    .description("Create and validate provider-neutral Decision Receipt adapters");

  receiptAdapter
    .command("validate <inputPath>")
    .description("Validate a provider result against the strict adapter v1 contract")
    .action((inputPath) => {
      const sourcePath = path.resolve(String(inputPath));
      if (!fs.existsSync(sourcePath) || !fs.statSync(sourcePath).isFile()) throw new Error(`adapter result file does not exist: ${sourcePath}`);
      const parsed = JSON.parse(readBoundedTextFileSync(sourcePath, "adapter result"));
      const validation = validateDecisionReceiptAdapterResult(parsed);
      if (!validation.valid) throw new Error(`adapter contract is invalid: ${validation.errors.join("; ")}`);
      console.log("Adapter contract: valid");
      console.log("Contract version: 1.0.0");
      console.log("Provider-private and executable fields: absent");
    });

  receiptAdapter
    .command("create <id>")
    .description("Create a strict pass-through adapter scaffold with a synthetic contract fixture")
    .requiredOption("--engine <name>", "External engine name")
    .requiredOption("--engine-version <version>", "Tested external engine version")
    .option("--output <path>", "Destination directory")
    .option("--force", "Replace files in an existing destination")
    .action((id, options) => {
      const destination = options.output
        ? path.resolve(String(options.output))
        : path.resolve("adapters", String(id));
      const written = createAdapterScaffold({
        id: String(id),
        engine: String(options.engine),
        engineVersion: String(options.engineVersion),
        outputDir: destination,
        force: Boolean(options.force)
      });
      console.log("Adapter scaffold created.");
      console.log(`Directory: ${written.outputDir}`);
      console.log(`Adapter: ${written.adapterPath}`);
      console.log(`Synthetic fixture: ${written.fixturePath}`);
    });

  receipt
    .command("verify <directory>")
    .description("Verify receipt structure, evidence references, and exported file hashes offline")
    .action((directory) => {
      const result = verifyReceiptDirectory(String(directory));
      console.log(`Receipt: ${path.resolve(String(directory))}`);
      console.log(`Checked files: ${result.checkedFiles}`);
      console.log(`Status: ${result.valid ? "valid" : "invalid"}`);
      if (!result.valid) {
        for (const error of result.errors) {
          console.error(`- ${error}`);
        }
        process.exitCode = 1;
      } else {
        console.log("Evidence references, source snapshots, and integrity hashes are consistent.");
        console.log("Note: hashes do not prove that a source is true, complete, authorized, or fresh.");
      }
    });

  receipt
    .command("compare <earlierDirectory> <laterDirectory>")
    .description("Compare two verified decision receipts and explain why the decision changed")
    .option("--format <format>", "Comparison format: markdown or json", "markdown")
    .option("--output <path>", "Destination file path")
    .option("--dry-run", "Preview the comparison without writing")
    .option("--force", "Replace an existing output file")
    .action((earlierDirectory, laterDirectory, options) => {
      const earlierVerification = verifyReceiptDirectory(String(earlierDirectory));
      const laterVerification = verifyReceiptDirectory(String(laterDirectory));
      if (!earlierVerification.valid) {
        throw new Error(`earlier receipt is invalid: ${earlierVerification.errors.join("; ")}`);
      }
      if (!laterVerification.valid) {
        throw new Error(`later receipt is invalid: ${laterVerification.errors.join("; ")}`);
      }
      const format = parseJobExportFormat(String(options.format), ["markdown", "json"]) as "markdown" | "json";
      const comparison = compareDecisionReceipts(
        earlierVerification.receipt!,
        laterVerification.receipt!
      );
      const outputPath = options.output
        ? path.resolve(String(options.output))
        : path.resolve("reports", "receipts", "decision-diff", `receipt-diff.${exportExtension(format)}`);
      writeLocalExport({
        outputPath,
        content: renderDecisionReceiptComparison(comparison, format),
        force: Boolean(options.force),
        dryRun: Boolean(options.dryRun),
        summary: [
          `Earlier: ${comparison.earlierTitle}`,
          `Later: ${comparison.laterTitle}`,
          `New sources: ${comparison.newSources.length}`,
          `Sources no longer present: ${comparison.disappearedSources.length}`,
          `Existing source URLs changed: ${comparison.changedSources.length}`,
          `Changed claims: ${comparison.changedClaims.length}`,
          `Changed contradictions: ${comparison.changedContradictions.length}`,
          `Limitations added/removed: ${comparison.addedLimitations.length}/${comparison.removedLimitations.length}`,
          `Next validation changed: ${comparison.changes.nextValidation ? "yes" : "no"}`,
          `Run provenance changed: ${comparison.changes.provenance ? "yes" : "no"}`,
          `Decision changed: ${comparison.decisionChanged ? "yes" : "no"}`
        ]
      });
    });

  receipt
    .command("import <inputPath>")
    .description("Import a provider-neutral research result into a validated receipt package")
    .option("--output <path>", "Destination directory for the imported package")
    .option("--force", "Replace files in an existing destination")
    .action((inputPath, options) => {
      const sourcePath = path.resolve(String(inputPath));
      if (!fs.existsSync(sourcePath)) {
        throw new Error(`external result file does not exist: ${sourcePath}`);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(readBoundedTextFileSync(sourcePath, "external result"));
      } catch (error) {
        throw new Error(`could not parse external result JSON: ${error instanceof Error ? error.message : String(error)}`);
      }
      const outputDir = options.output
        ? path.resolve(String(options.output))
        : path.resolve("reports", "receipts", "imports", path.basename(sourcePath, path.extname(sourcePath)));
      const written = importExternalDecisionResult({
        result: parsed as Parameters<typeof importExternalDecisionResult>[0]["result"],
        outputDir,
        force: Boolean(options.force)
      });
      const verification = verifyReceiptDirectory(outputDir);
      if (!verification.valid) {
        throw new Error(`imported receipt failed validation: ${verification.errors.join("; ")}`);
      }
      console.log("External result imported as a valid receipt.");
      console.log(`Package: ${outputDir}`);
      console.log(`Receipt: ${written.receiptPath}`);
      console.log(`Snapshots: ${written.snapshotPaths.length}`);
      console.log("Status: valid");
    });

  receipt
    .command("sign <directory>")
    .description("Attach an optional Ed25519 operator signature to a receipt")
    .requiredOption("--private-key <path>", "Path to an Ed25519 private key in PEM format")
    .requiredOption("--key-id <id>", "Human-readable key identifier")
    .action((directory, options) => {
      const privateKeyPath = path.resolve(String(options.privateKey));
      if (!fs.existsSync(privateKeyPath)) {
        throw new Error(`private key file does not exist: ${privateKeyPath}`);
      }
      const receiptPath = signReceiptDirectory({
        directory: String(directory),
        privateKey: readBoundedTextFileSync(privateKeyPath, "private key"),
        keyId: String(options.keyId)
      });
      const verification = verifyReceiptDirectory(String(directory));
      if (!verification.valid) {
        throw new Error(`signed receipt failed validation: ${verification.errors.join("; ")}`);
      }
      console.log("Operator signature attached and verified.");
      console.log(`Receipt: ${receiptPath}`);
      console.log(`Key ID: ${String(options.keyId)}`);
      console.log("Status: valid");
      console.log("Note: the signature attests to control of the key, not to the truth of the decision.");
    });

  const browser = program
    .command("browser")
    .description("Inspect the configured local Chrome DevTools Protocol endpoint without opening a page");

  browser
    .command("status")
    .description("Show the configured CDP backend and its safe operating boundary")
    .action(async () => {
      const status = await inspectCdpBackend();
      console.log(`CDP endpoint: ${status.endpoint}`);
      console.log(`Reachable: ${status.reachable ? "yes" : "no"}`);
      console.log(`Backend: ${status.backend}`);
      if (status.browser) console.log(`Browser: ${status.browser}`);
      if (status.protocolVersion) console.log(`Protocol: ${status.protocolVersion}`);
      console.log(`Status: ${status.message}`);
      console.log("Permission: status does not launch, restart, attach to, or navigate a browser.");
      if (status.backend === "lightpanda" || status.backend === "unavailable") {
        console.log("Guidance: Lightpanda is the default managed backend; use npm run lightpanda:start to start it deliberately.");
      } else if (status.backend === "chrome") {
        console.log("Guidance: Chrome/Chromium is an operator-managed CDP backend. Keep its debugging port local and manage its lifecycle yourself.");
      } else {
        console.log("Guidance: this endpoint is reachable but unrecognized; use a browser that supports the CDP operations needed by the workflow.");
      }
    });

  program
    .command("github")
    .description("Research GitHub repositories with the general-purpose browser scanner")
    .requiredOption("--url <url>", "HTTPS github.com/search URL to scan")
    .option("--pages <number>", "Maximum number of pages to scrape", (value) => parsePositiveInteger(value, "pages"), 10)
    .requiredOption("--criteria <text>", "Claude evaluation criteria")
    .option("--resume", "Resume the latest cached GitHub run")
    .option("--cache <path>", "Use a specific cache file")
    .option("--report <path>", "Write the Markdown report to a specific path")
    .action(async (options) => {
      ensureLlmRuntimeEnvironment("github");
      const task = new GitHubScannerTask({
        url: String(options.url),
        pages: Number(options.pages),
        criteria: String(options.criteria),
        resume: Boolean(options.resume),
        cachePath: options.cache ? path.resolve(String(options.cache)) : undefined,
        reportPath: options.report ? path.resolve(String(options.report)) : undefined
      });

      const result = await task.run();
      console.log(`GitHub scan complete.`);
      console.log(`Job ID: ${result.jobId}`);
      console.log(`Job DB: ${result.databasePath}`);
      console.log(`Cache: ${result.cachePath}`);
      console.log(`Report: ${result.reportPath}`);
      console.log(`Repositories found: ${result.reposFound}`);
      console.log(`Top picks: ${result.winners.length}`);
    });

  program
    .command("playstore")
    .description("Research Play Store results with the general-purpose browser scanner")
    .requiredOption("--query <query>", "Google Play search keyword")
    .option(
      "--analyze-top <number>",
      "Number of apps to analyze in detail",
      (value) => parsePositiveInteger(value, "analyze-top"),
      5
    )
    .option("--resume", "Resume the latest cached Play Store run")
    .option("--cache <path>", "Use a specific cache file")
    .option("--report <path>", "Write the Markdown report to a specific path")
    .action(async (options) => {
      ensureLlmRuntimeEnvironment("playstore");
      const task = new PlayStoreAnalyzerTask({
        query: String(options.query),
        analyzeTop: Number(options.analyzeTop),
        resume: Boolean(options.resume),
        cachePath: options.cache ? path.resolve(String(options.cache)) : undefined,
        reportPath: options.report ? path.resolve(String(options.report)) : undefined
      });

      const result = await task.run();
      console.log(`Play Store analysis complete.`);
      console.log(`Job ID: ${result.jobId}`);
      console.log(`Job DB: ${result.databasePath}`);
      console.log(`Cache: ${result.cachePath}`);
      console.log(`Report: ${result.reportPath}`);
      console.log(`Search results found: ${result.summariesFound}`);
      console.log(`Apps analyzed: ${result.analyzedApps}`);
    });

  const agent = program
    .command("agent")
    .description("General-purpose browser agent jobs with planning, research, drafts, and reports");

  agent
    .command("run <instruction>")
    .description("Run a long-form agent job immediately")
    .option("--resume", "Resume the latest cached agent run")
    .option("--cache <path>", "Use a specific cache file")
    .option("--report <path>", "Write the Markdown report to a specific path")
    .option("--memory <path>", "Load product context from a Markdown or text file (max 16 KB)")
    .option(
      "--max-queries <number>",
      "Maximum number of research queries to execute",
      (value) => parsePositiveInteger(value, "max-queries")
    )
    .option(
      "--max-results <number>",
      "Maximum search results to capture per query",
      (value) => parsePositiveInteger(value, "max-results"),
      5
    )
    .option(
      "--fetch-batch-size <number>",
      "How many result pages to fetch before checkpointing progress",
      (value) => parsePositiveInteger(value, "fetch-batch-size"),
      5
    )
    .option(
      "--research-duration <duration>",
      "Keep expanding research until this time budget is consumed, for example 30m or 2h",
      (value) => parseDurationMinutes(value, "research-duration")
    )
    .option(
      "--max-runtime-hours <number>",
      "Soft runtime budget for a long-running job execution window",
      (value) => parsePositiveInteger(value, "max-runtime-hours"),
      6
    )
    .option(
      "--lease-ttl-minutes <number>",
      "Execution lease TTL before a stale run becomes recoverable",
      (value) => parsePositiveInteger(value, "lease-ttl-minutes"),
      15
    )
    .action(async (instruction, options) => {
      ensureLlmRuntimeEnvironment("agent run");
      const task = new AgentRunnerTask({
        instruction: normalizeText(String(instruction)),
        resume: Boolean(options.resume),
        cachePath: options.cache ? path.resolve(String(options.cache)) : undefined,
        reportPath: options.report ? path.resolve(String(options.report)) : undefined,
        memoryPath: options.memory ? path.resolve(String(options.memory)) : undefined,
        maxQueries:
          options.maxQueries !== undefined ? Number(options.maxQueries) : undefined,
        maxResultsPerQuery: Number(options.maxResults),
        fetchBatchSize: Number(options.fetchBatchSize),
        researchDurationMinutes:
          options.researchDuration !== undefined ? Number(options.researchDuration) : undefined,
        maxRuntimeHours: Number(options.maxRuntimeHours),
        leaseTtlMinutes: Number(options.leaseTtlMinutes)
      });

      const result = await task.run();
      console.log(`Agent job update.`);
      console.log(`Status: ${result.status}`);
      console.log(`Expected time: ${result.expectedMinutes} minutes`);
      console.log(`Actual runtime: ${result.elapsedMinutes} minutes`);
      console.log(`Job ID: ${result.jobId}`);
      console.log(`Job DB: ${result.databasePath}`);
      console.log(`Cache: ${result.cachePath}`);
      console.log(`Report: ${result.reportPath}`);
      console.log(`Artifacts: ${result.artifactDir}`);
    });

  agent
    .command("enqueue <instruction>")
    .description("Queue a long-form agent job for a worker")
    .option("--cache <path>", "Use a specific cache file")
    .option("--report <path>", "Write the Markdown report to a specific path")
    .option("--memory <path>", "Load product context from a Markdown or text file (max 16 KB)")
    .option(
      "--max-queries <number>",
      "Maximum number of research queries to execute",
      (value) => parsePositiveInteger(value, "max-queries")
    )
    .option(
      "--max-results <number>",
      "Maximum search results to capture per query",
      (value) => parsePositiveInteger(value, "max-results"),
      5
    )
    .option(
      "--fetch-batch-size <number>",
      "How many result pages to fetch before checkpointing progress",
      (value) => parsePositiveInteger(value, "fetch-batch-size"),
      5
    )
    .option(
      "--research-duration <duration>",
      "Keep expanding research until this time budget is consumed, for example 30m or 2h",
      (value) => parseDurationMinutes(value, "research-duration")
    )
    .option(
      "--max-runtime-hours <number>",
      "Soft runtime budget for a long-running job execution window",
      (value) => parsePositiveInteger(value, "max-runtime-hours"),
      6
    )
    .option(
      "--lease-ttl-minutes <number>",
      "Execution lease TTL before a stale run becomes recoverable",
      (value) => parsePositiveInteger(value, "lease-ttl-minutes"),
      15
    )
    .option(
      "--delay-seconds <number>",
      "Delay before the queued job becomes runnable",
      (value) => parsePositiveInteger(value, "delay-seconds"),
      0
    )
    .action((instruction, options) => {
      ensureLlmRuntimeEnvironment("agent enqueue");
      const queued = enqueueQueuedAgentJob({
        payload: {
          taskType: "agent",
          mode: "agent",
          label: normalizeText(String(instruction)).slice(0, 120),
          options: {
            instruction: normalizeText(String(instruction)),
            resume: false,
            cachePath: options.cache ? path.resolve(String(options.cache)) : undefined,
            reportPath: options.report ? path.resolve(String(options.report)) : undefined,
            memoryPath: options.memory ? path.resolve(String(options.memory)) : undefined,
            maxQueries:
              options.maxQueries !== undefined ? Number(options.maxQueries) : undefined,
            maxResultsPerQuery: Number(options.maxResults),
            fetchBatchSize: Number(options.fetchBatchSize),
            researchDurationMinutes:
              options.researchDuration !== undefined ? Number(options.researchDuration) : undefined,
            maxRuntimeHours: Number(options.maxRuntimeHours),
            leaseTtlMinutes: Number(options.leaseTtlMinutes)
          }
        },
        delaySeconds: Number(options.delaySeconds)
      });

      console.log(`Queued agent job.`);
      console.log(`Queue ID: ${queued.queueId}`);
      console.log(`Job DB: ${queued.databasePath}`);
      console.log(`Cache: ${queued.cachePath}`);
      console.log(`Report: ${queued.reportPath}`);
    });

  const workflow = program
    .command("workflow")
    .description("Run opinionated long-form research templates");

  workflow
    .command("preview <template>")
    .description("Show a workflow's budget, output path, and source-policy boundary without running it")
    .requiredOption("--topic <text>", "Topic, niche, or seed question to research")
    .option("--preset <name>", "Workflow preset: fast, focused, standard, or deep", "standard")
    .action((templateId, options) => {
      const template = getWorkflowTemplate(String(templateId));
      if (!template) throw new Error(`Unknown workflow template: ${templateId}`);
      const resolved = buildWorkflowRunOptions({ templateId: template.id, topic: normalizeText(String(options.topic)), presetId: normalizeText(String(options.preset)).toLowerCase() });
      console.log(`Workflow preview: ${template.title}`);
      console.log(`Decision focus: ${template.decisionFocus ?? template.description}`);
      console.log(`Prefer sources: ${(template.preferredSources ?? ["official documentation", "public product pages", "public community discussions"]).join("; ")}`);
      console.log(`Preset: ${resolved.workflowPresetId}`);
      console.log(`Budget: ${resolved.maxQueries} queries, ${resolved.maxResultsPerQuery} results/query, ${resolved.fetchBatchSize} fetches/batch, ${resolved.maxRuntimeHours}h soft maximum`);
      console.log(`Output: ${resolved.reportPath}`);
      console.log("Safety: public HTTP(S) URLs only; private/local targets, credentials in URLs, configured blocked domains, and detected prompt-injection pages are quarantined.");
      console.log("Permission: no browser, source fetch, LLM request, or file write occurs during preview.");
    });

  workflow
    .command("scaffold <id>")
    .description("Create a reviewable workflow proposal with definition, example, and test plan")
    .requiredOption("--title <text>", "Operator-facing workflow title")
    .requiredOption("--category <text>", "Decision category")
    .option("--output <path>", "Proposal root directory", "workflows/proposals")
    .option("--force", "Replace an existing proposal scaffold")
    .action((id, options) => {
      const written = writeWorkflowProposalScaffold({
        id: String(id),
        title: normalizeText(String(options.title)),
        category: normalizeText(String(options.category)),
        outputDir: String(options.output),
        force: Boolean(options.force)
      });
      console.log("Workflow proposal scaffold created.");
      console.log(`Definition: ${written.definitionPath}`);
      console.log(`Example: ${written.examplePath}`);
      console.log(`Fixture: ${written.fixturePath}`);
      console.log(`Test plan: ${written.testPlanPath}`);
      console.log("Next: replace scaffold placeholders, run workflow validate on the definition, then request reviewer evidence and fixture coverage.");
    });

  workflow
    .command("validate <definition>")
    .description("Validate a workflow proposal schema without registering or running it")
    .action((definition) => {
      const result = validateWorkflowProposalFile(String(definition));
      for (const line of formatWorkflowProposalValidation(result)) {
        console.log(line);
      }
      console.log("Permission: validation does not register a workflow, launch a browser, call an LLM, or write a file.");
      if (!result.valid) {
        throw new Error("workflow proposal validation failed; fix every listed error before requesting review");
      }
    });

  const pack = program
    .command("pack")
    .description("Create review-gated, multi-step decision plans without automatically launching work");

  pack
    .command("list")
    .description("List decision packs")
    .action(() => {
      console.log(`Available packs: ${DECISION_PACKS.length}`);
      for (const definition of DECISION_PACKS) {
        console.log(`- ${definition.id}: ${definition.title}`);
        console.log(`  ${definition.description}`);
      }
    });

  pack
    .command("plan <id>")
    .description("Write a review-gated pack plan; it never launches browser or LLM work")
    .requiredOption("--topic <text>", "Topic, niche, or seed question to research")
    .option("--audience <text>", "Optional audience to optimize the plan for")
    .option("--context <text>", "Optional business context or constraint")
    .option("--preset <name>", "Preset for generated workflow commands", "standard")
    .option("--output <path>", "Write the plan to a specific Markdown file")
    .option("--force", "Replace an existing plan file")
    .option("--dry-run", "Print the review-gated plan and bounds without writing a file")
    .action((id, options) => {
      const definition = getDecisionPack(String(id));
      if (!definition) throw new Error(`Unknown decision pack: ${id}`);
      const topic = normalizeText(String(options.topic));
      const content = renderDecisionPackPlan({ pack: definition, topic, preset: normalizeText(String(options.preset)).toLowerCase(), audience: options.audience ? normalizeText(String(options.audience)) : null, context: options.context ? normalizeText(String(options.context)) : null });
      if (options.dryRun) {
        console.log("Review-gated decision pack preview (nothing written or launched).");
        console.log(content);
        return;
      }
      const outputPath = options.output ? path.resolve(String(options.output)) : path.join(process.cwd(), "reports", "packs", definition.id, topic.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "topic", "plan.md");
      writeLocalOutput(outputPath, `${content}\n`, Boolean(options.force));
      console.log("Review-gated decision pack plan created.");
      console.log(`Plan: ${outputPath}`);
      console.log("Next: preview or run only the first listed workflow, then review its evidence package before continuing.");
    });

  workflow
    .command("list")
    .description("List workflow templates, with optional catalog filters")
    .option("--category <text>", "Only show workflows whose category matches this text")
    .option("--search <text>", "Only show workflows matching an id, title, tag, or description")
    .action((options) => {
      const categoryFilter = options.category ? normalizeText(String(options.category)).toLowerCase() : "";
      const searchFilter = options.search ? normalizeText(String(options.search)).toLowerCase() : "";
      const templates = listWorkflowTemplates().filter((template) => {
        const categoryMatches = !categoryFilter || (template.category ?? "").toLowerCase().includes(categoryFilter);
        const searchable = [
          template.id,
          template.title,
          template.description,
          template.category ?? "",
          ...(template.tags ?? [])
        ].join(" ").toLowerCase();
        return categoryMatches && (!searchFilter || searchable.includes(searchFilter));
      });
      console.log(`Available workflows: ${templates.length}`);
      if (templates.length === 0) {
        console.log("No workflows match the supplied filters.");
        return;
      }
      for (const template of templates) {
        console.log(`- ${template.id}: ${template.title}`);
        console.log(`  ${template.description}`);
        if (template.category) {
          console.log(`  Category: ${template.category}`);
        }
        console.log(`  Default preset: ${template.defaultPresetId}`);
        console.log(`  Example: ${template.examplePath}`);
      }
    });

  workflow
    .command("run <template>")
    .description("Run a workflow template immediately")
    .requiredOption("--topic <text>", "Topic, niche, or seed question to research")
    .option("--audience <text>", "Optional audience to optimize the report for")
    .option("--context <text>", "Optional extra instructions or business context")
    .option("--preset <name>", "Workflow preset: fast, standard, or deep", "standard")
    .option("--resume", "Resume the latest cached workflow run")
    .option("--cache <path>", "Use a specific cache file")
    .option("--report <path>", "Write the Markdown report to a specific path")
    .option("--memory <path>", "Load product context from a Markdown or text file (max 16 KB)")
    .option(
      "--max-queries <number>",
      "Override the template query budget",
      (value) => parsePositiveInteger(value, "max-queries")
    )
    .option(
      "--max-results <number>",
      "Override the template result budget per query",
      (value) => parsePositiveInteger(value, "max-results")
    )
    .option(
      "--fetch-batch-size <number>",
      "Override the template fetch batch size",
      (value) => parsePositiveInteger(value, "fetch-batch-size")
    )
    .option(
      "--research-duration <duration>",
      "Override the template research duration budget, for example 30m or 2h",
      (value) => parseDurationMinutes(value, "research-duration")
    )
    .option(
      "--max-runtime-hours <number>",
      "Override the template runtime budget",
      (value) => parsePositiveInteger(value, "max-runtime-hours")
    )
    .option(
      "--lease-ttl-minutes <number>",
      "Execution lease TTL before a stale run becomes recoverable",
      (value) => parsePositiveInteger(value, "lease-ttl-minutes")
    )
    .action(async (templateId, options) => {
      const template = getWorkflowTemplate(String(templateId));
      if (!template) {
        throw new Error(`Unknown workflow template: ${templateId}`);
      }
      const preset = getWorkflowPreset(
        template,
        options.preset ? normalizeText(String(options.preset)).toLowerCase() : undefined
      );
      ensureLlmRuntimeEnvironment(`workflow run ${template.id}`);

      const task = new AgentRunnerTask(
        buildWorkflowRunOptions({
          templateId: template.id,
          topic: normalizeText(String(options.topic)),
          audience: options.audience ? normalizeText(String(options.audience)) : null,
          context: options.context ? normalizeText(String(options.context)) : null,
          presetId: options.preset ? normalizeText(String(options.preset)).toLowerCase() : undefined,
          overrides: {
            resume: Boolean(options.resume),
            cachePath: options.cache ? path.resolve(String(options.cache)) : undefined,
            reportPath: options.report ? path.resolve(String(options.report)) : undefined,
            memoryPath: options.memory ? path.resolve(String(options.memory)) : undefined,
            maxQueries:
              options.maxQueries !== undefined ? Number(options.maxQueries) : undefined,
            maxResultsPerQuery:
              options.maxResults !== undefined ? Number(options.maxResults) : undefined,
            fetchBatchSize:
              options.fetchBatchSize !== undefined ? Number(options.fetchBatchSize) : undefined,
            researchDurationMinutes:
              options.researchDuration !== undefined ? Number(options.researchDuration) : undefined,
            maxRuntimeHours:
              options.maxRuntimeHours !== undefined ? Number(options.maxRuntimeHours) : undefined,
            leaseTtlMinutes:
              options.leaseTtlMinutes !== undefined ? Number(options.leaseTtlMinutes) : undefined
          }
        })
      );

      const result = await task.run();
      console.log(`Workflow job update.`);
      console.log(`Template: ${template.id}`);
      console.log(`Preset: ${preset.id} (${preset.description})`);
      console.log(`Status: ${result.status}`);
      console.log(`Expected time: ${result.expectedMinutes} minutes`);
      console.log(`Actual runtime: ${result.elapsedMinutes} minutes`);
      console.log(`Job ID: ${result.jobId}`);
      console.log(`Job DB: ${result.databasePath}`);
      console.log(`Cache: ${result.cachePath}`);
      console.log(`Report: ${result.reportPath}`);
      console.log(`Artifacts: ${result.artifactDir}`);
    });

  workflow
    .command("enqueue <template>")
    .description("Queue a workflow template for a worker")
    .requiredOption("--topic <text>", "Topic, niche, or seed question to research")
    .option("--audience <text>", "Optional audience to optimize the report for")
    .option("--context <text>", "Optional extra instructions or business context")
    .option("--preset <name>", "Workflow preset: fast, standard, or deep", "standard")
    .option("--cache <path>", "Use a specific cache file")
    .option("--report <path>", "Write the Markdown report to a specific path")
    .option("--memory <path>", "Load product context from a Markdown or text file (max 16 KB)")
    .option(
      "--max-queries <number>",
      "Override the template query budget",
      (value) => parsePositiveInteger(value, "max-queries")
    )
    .option(
      "--max-results <number>",
      "Override the template result budget per query",
      (value) => parsePositiveInteger(value, "max-results")
    )
    .option(
      "--fetch-batch-size <number>",
      "Override the template fetch batch size",
      (value) => parsePositiveInteger(value, "fetch-batch-size")
    )
    .option(
      "--research-duration <duration>",
      "Override the template research duration budget, for example 30m or 2h",
      (value) => parseDurationMinutes(value, "research-duration")
    )
    .option(
      "--max-runtime-hours <number>",
      "Override the template runtime budget",
      (value) => parsePositiveInteger(value, "max-runtime-hours")
    )
    .option(
      "--lease-ttl-minutes <number>",
      "Execution lease TTL before a stale run becomes recoverable",
      (value) => parsePositiveInteger(value, "lease-ttl-minutes")
    )
    .option(
      "--delay-seconds <number>",
      "Delay before the queued job becomes runnable",
      (value) => parsePositiveInteger(value, "delay-seconds"),
      0
    )
    .action((templateId, options) => {
      const template = getWorkflowTemplate(String(templateId));
      if (!template) {
        throw new Error(`Unknown workflow template: ${templateId}`);
      }
      const preset = getWorkflowPreset(
        template,
        options.preset ? normalizeText(String(options.preset)).toLowerCase() : undefined
      );
      ensureLlmRuntimeEnvironment(`workflow enqueue ${template.id}`);

      const payloadOptions = buildWorkflowRunOptions({
        templateId: template.id,
        topic: normalizeText(String(options.topic)),
        audience: options.audience ? normalizeText(String(options.audience)) : null,
        context: options.context ? normalizeText(String(options.context)) : null,
        presetId: options.preset ? normalizeText(String(options.preset)).toLowerCase() : undefined,
        overrides: {
          resume: false,
          cachePath: options.cache ? path.resolve(String(options.cache)) : undefined,
          reportPath: options.report ? path.resolve(String(options.report)) : undefined,
          memoryPath: options.memory ? path.resolve(String(options.memory)) : undefined,
          maxQueries:
            options.maxQueries !== undefined ? Number(options.maxQueries) : undefined,
          maxResultsPerQuery:
            options.maxResults !== undefined ? Number(options.maxResults) : undefined,
          fetchBatchSize:
            options.fetchBatchSize !== undefined ? Number(options.fetchBatchSize) : undefined,
          researchDurationMinutes:
            options.researchDuration !== undefined ? Number(options.researchDuration) : undefined,
          maxRuntimeHours:
            options.maxRuntimeHours !== undefined ? Number(options.maxRuntimeHours) : undefined,
          leaseTtlMinutes:
            options.leaseTtlMinutes !== undefined ? Number(options.leaseTtlMinutes) : undefined
        }
      });

      const queued = enqueueQueuedAgentJob({
        payload: {
          taskType: "agent",
          mode: "workflow",
          label: payloadOptions.jobTitle ?? template.title,
          options: payloadOptions
        },
        delaySeconds: Number(options.delaySeconds)
      });

      console.log(`Queued workflow job.`);
      console.log(`Template: ${template.id}`);
      console.log(`Preset: ${preset.id} (${preset.description})`);
      console.log(`Queue ID: ${queued.queueId}`);
      console.log(`Job DB: ${queued.databasePath}`);
      console.log(`Cache: ${queued.cachePath}`);
      console.log(`Report: ${queued.reportPath}`);
    });

  const queue = program
    .command("queue")
    .description("Inspect the long-running job queue");

  queue
    .command("list")
    .description("List queued jobs and their current state")
    .option("--status <status>", "Filter by queue status")
    .action((options) => {
      const queuedJobs = listQueuedJobs({
        status: options.status
      });
      if (queuedJobs.length === 0) {
        console.log("No queued jobs.");
        return;
      }

      for (const queuedJob of queuedJobs) {
        console.log(`Queue item: ${queuedJob.queueId}`);
        console.log(`  Status: ${queuedJob.status}`);
        console.log(`  Attempts: ${queuedJob.attempts}/${queuedJob.maxAttempts}`);
        console.log(`  Job ID: ${queuedJob.jobId ?? "-"}`);
        console.log(`  Label: ${queuedJob.label}`);
      }
    });

  queue
    .command("pause <queueId>")
    .description("Pause a queued job")
    .action((queueId) => {
      const queuedJob = getQueuedJob({
        queueId: String(queueId)
      });
      if (!queuedJob) {
        throw new Error(`Unknown queue item: ${queueId}`);
      }
      const updated = controlQueuedJob({
        queueId: String(queueId),
        action: "pause"
      });
      if (queuedJob.status === "running" && queuedJob.jobId) {
        requestAgentJobControl({
          jobId: queuedJob.jobId,
          action: "pause"
        });
      }
      console.log(`Queue item updated.`);
      console.log(`Queue ID: ${queuedJob.queueId}`);
      console.log(`Status: ${updated?.status ?? queuedJob.status}`);
      console.log(`Control: ${updated?.controlAction ?? "-"}`);
      console.log(`Label: ${queuedJob.label}`);
    });

  queue
    .command("resume <queueId>")
    .description("Resume a paused queued job")
    .action((queueId) => {
      const updated = controlQueuedJob({
        queueId: String(queueId),
        action: "resume"
      });
      if (!updated) {
        throw new Error(`Unknown queue item: ${queueId}`);
      }
      console.log(`Queue item updated.`);
      console.log(`Queue ID: ${updated.queueId}`);
      console.log(`Status: ${updated.status}`);
    });

  queue
    .command("cancel <queueId>")
    .description("Cancel a queued job")
    .action((queueId) => {
      const queuedJob = getQueuedJob({
        queueId: String(queueId)
      });
      if (!queuedJob) {
        throw new Error(`Unknown queue item: ${queueId}`);
      }
      const updated = controlQueuedJob({
        queueId: String(queueId),
        action: "cancel"
      });
      if (queuedJob.status === "running" && queuedJob.jobId) {
        requestAgentJobControl({
          jobId: queuedJob.jobId,
          action: "cancel"
        });
      }
      console.log(`Queue item updated.`);
      console.log(`Queue ID: ${String(queueId)}`);
      console.log(`Status: ${updated?.status ?? queuedJob.status}`);
      console.log(`Label: ${queuedJob.label}`);
    });

  queue
    .command("retry <queueId>")
    .description("Retry a failed queued job")
    .action((queueId) => {
      const updated = controlQueuedJob({
        queueId: String(queueId),
        action: "retry"
      });
      if (!updated) {
        throw new Error(`Unknown queue item: ${queueId}`);
      }
      console.log(`Queue item updated.`);
      console.log(`Queue ID: ${updated.queueId}`);
      console.log(`Status: ${updated.status}`);
    });

  const job = program
    .command("job")
    .description("Control and inspect stored jobs");

  job
    .command("pause <jobId>")
    .description("Request a pause for a stored job")
    .action((jobId) => {
      const updated = requestAgentJobControl({
        jobId: String(jobId),
        action: "pause"
      });
      if (!updated) {
        throw new Error(`Unknown job: ${jobId}`);
      }
      console.log(`Pause requested.`);
      console.log(`Job ID: ${updated.jobId}`);
      console.log(`Status: ${updated.status}`);
      console.log(`Control: ${updated.controlAction ?? "-"}`);
    });

  job
    .command("cancel <jobId>")
    .description("Request a cancel for a stored job")
    .action((jobId) => {
      const updated = requestAgentJobControl({
        jobId: String(jobId),
        action: "cancel"
      });
      if (!updated) {
        throw new Error(`Unknown job: ${jobId}`);
      }
      console.log(`Cancel requested.`);
      console.log(`Job ID: ${updated.jobId}`);
      console.log(`Status: ${updated.status}`);
      console.log(`Control: ${updated.controlAction ?? "-"}`);
    });

  job
    .command("resume <jobId>")
    .description("Resume a paused stored job")
    .action((jobId) => {
      const resumed = resumeAgentJob({
        jobId: String(jobId)
      });
      console.log(`Resume enqueued.`);
      console.log(`Job ID: ${String(jobId)}`);
      console.log(`Queue ID: ${resumed.queueId}`);
      console.log(`Reused paused queue: ${resumed.resumedExistingQueue ? "yes" : "no"}`);
      console.log(`Job DB: ${resumed.databasePath}`);
    });

  job
    .command("rerun <jobId>")
    .description("Queue a rerun of a stored job")
    .action((jobId) => {
      const rerun = rerunAgentJob({
        jobId: String(jobId)
      });
      console.log(`Rerun enqueued.`);
      console.log(`Source Job ID: ${String(jobId)}`);
      console.log(`Queue ID: ${rerun.queueId}`);
      console.log(`Job DB: ${rerun.databasePath}`);
    });

  job
    .command("logs <jobId>")
    .description("Print recent stored job log events")
    .option(
      "--limit <number>",
      "Maximum number of log events to print",
      (value) => parsePositiveInteger(value, "limit"),
      50
    )
    .option("--output <path>", "Write the job log events to a file")
    .option("--force", "Replace an existing job log file")
    .action((jobId, options) => {
      const events = listJobRunEvents({
        jobId: String(jobId),
        limit: Number(options.limit)
      });
      if (events.length === 0) {
        console.log("No job events found.");
        return;
      }

      const renderedLines = [
        `Job logs: ${String(jobId)}`,
        `Events returned: ${events.length}`,
        ...events.flatMap((event) => [
          `- ${event.createdAt}`,
          `  Type: ${event.eventType}`,
          `  Message: ${event.message}`
        ])
      ];

      if (options.output) {
        const outputPath = path.resolve(String(options.output));
        writeLocalOutput(outputPath, `${renderedLines.join("\n")}\n`, Boolean(options.force));
        console.log(`Wrote job logs to ${outputPath}`);
      } else {
        for (const line of renderedLines) {
          console.log(line);
        }
      }
    });

  job
    .command("export <jobId>")
    .description("Export a local job as shareable Markdown, JSON, or source CSV; no data leaves this machine")
    .option("--format <format>", "Export format: markdown, json, or csv", "markdown")
    .option("--output <path>", "Destination file path")
    .option("--redact", "Redact credentials, emails, local paths, and secret environment values")
    .option("--dry-run", "Preview exactly what would be exported without writing")
    .option("--force", "Replace an existing export file")
    .action((jobId, options) => {
      const detail = getStoredJobDetail({ jobId: String(jobId) });
      if (!detail) {
        throw new Error(`Unknown job: ${jobId}`);
      }
      const format = parseJobExportFormat(String(options.format), ["markdown", "json", "csv"]);
      const data = buildJobExportData(detail);
      const outputPath = options.output
        ? path.resolve(String(options.output))
        : path.resolve("reports", "exports", `${detail.job.jobId}.${exportExtension(format)}`);
      writeLocalExport({
        outputPath,
        content: renderJobExport(data, format, Boolean(options.redact)),
        force: Boolean(options.force),
        dryRun: Boolean(options.dryRun),
        summary: [
          `Job: ${data.job.id} (${data.job.status})`,
          `Format: ${format}`,
          `Sources: ${data.sources.length}`,
          `Redaction: ${options.redact ? "enabled" : "disabled"}`
        ]
      });
    });

  job
    .command("compare <leftJobId> <rightJobId>")
    .description("Compare two local jobs for source and conclusion changes without sending data anywhere")
    .option("--format <format>", "Comparison format: markdown or json", "markdown")
    .option("--output <path>", "Destination file path")
    .option("--redact", "Redact credentials, emails, local paths, and secret environment values")
    .option("--dry-run", "Preview the comparison export without writing")
    .option("--force", "Replace an existing comparison file")
    .action((leftJobId, rightJobId, options) => {
      const left = getStoredJobDetail({ jobId: String(leftJobId) });
      const right = getStoredJobDetail({ jobId: String(rightJobId) });
      if (!left) throw new Error(`Unknown job: ${leftJobId}`);
      if (!right) throw new Error(`Unknown job: ${rightJobId}`);
      const format = parseJobExportFormat(String(options.format), ["markdown", "json"]) as "markdown" | "json";
      const comparison = compareJobExports(buildJobExportData(left), buildJobExportData(right));
      const outputPath = options.output
        ? path.resolve(String(options.output))
        : path.resolve("reports", "exports", `${left.job.jobId}-vs-${right.job.jobId}.${exportExtension(format)}`);
      writeLocalExport({
        outputPath,
        content: renderJobComparison(comparison, format, Boolean(options.redact)),
        force: Boolean(options.force),
        dryRun: Boolean(options.dryRun),
        summary: [
          `Earlier job: ${comparison.leftJobId}`,
          `Later job: ${comparison.rightJobId}`,
          `New sources: ${comparison.newSources.length}`,
          `Sources no longer present: ${comparison.disappearedSources.length}`,
          `Existing sources changed: ${comparison.changedSources.length}`,
          `Decision changed: ${comparison.decisionChanged ? "yes" : "no"}`,
          `Redaction: ${options.redact ? "enabled" : "disabled"}`
        ]
      });
    });

  job
    .command("report <jobId>")
    .description("Print a recovery-focused report for a stored job")
    .action((jobId) => {
      const detail = getStoredJobDetail({
        jobId: String(jobId)
      });
      if (!detail) {
        throw new Error(`Unknown job: ${jobId}`);
      }

      const recoverableJobIds = new Set(
        listRecoverableJobs({
          limit: 200
        }).map((record) => record.jobId)
      );

      for (const line of formatStoredJobRecoveryReportLines(detail, recoverableJobIds)) {
        console.log(line);
      }
    });

  job
    .command("budget <jobId>")
    .description("Print a soft latency budget report for a stored job")
    .action((jobId) => {
      const detail = getStoredJobDetail({
        jobId: String(jobId)
      });
      if (!detail) {
        throw new Error(`Unknown job: ${jobId}`);
      }

      for (const line of formatStoredJobPerformanceBudgetLines(detail)) {
        console.log(line);
      }
    });

  queue
    .command("stats")
    .description("Show queue counts by status")
    .action(() => {
      const summary = getQueuedJobSummary();
      console.log(`Queue summary:`);
      console.log(`  Queued: ${summary.queued}`);
      console.log(`  Running: ${summary.running}`);
      console.log(`  Paused: ${summary.paused}`);
      console.log(`  Completed: ${summary.completed}`);
      console.log(`  Failed: ${summary.failed}`);
      console.log(`  Cancelled: ${summary.cancelled}`);
    });

  job
    .command("inspect <jobId>")
    .description("Show a stored job summary, steps, and artifact paths")
    .action((jobId) => {
      const detail = getStoredJobDetail({
        jobId: String(jobId)
      });
      if (!detail) {
        throw new Error(`Unknown job: ${jobId}`);
      }

      console.log(`Job ID: ${detail.job.jobId}`);
      console.log(`Title: ${detail.job.title}`);
      console.log(`Status: ${detail.job.status}`);
      console.log(`Task Type: ${detail.job.taskType}`);
      console.log(`Runtime Summary: ${formatStoredJobRuntimeSummary(detail)}`);
      console.log(`Report: ${detail.job.reportPath ?? "-"}`);
      console.log(`Artifact Dir: ${detail.job.artifactDir ?? "-"}`);
      console.log(`Steps: ${detail.steps.length}`);
      console.log(`Artifacts: ${detail.artifacts.length}`);
      console.log(
        `Evidence Graph: ${detail.evidenceGraph.nodes} nodes, ${detail.evidenceGraph.edges} edges, ` +
          `${detail.evidenceGraph.danglingEdges} dangling, ${detail.evidenceGraph.orphanNodes} orphaned`
      );

      if (detail.artifacts.length > 0) {
        console.log("Artifact paths:");
        for (const artifact of detail.artifacts) {
          console.log(`- ${artifact.artifactKey}: ${artifact.path}`);
        }
      }
    });

  const debug = program
    .command("debug")
    .description("Quick debugging shortcuts for local operators");

  debug
    .command("summary")
    .description("Show a compact runtime summary of stored jobs and the queue")
    .action(() => {
      const jobs = listStoredJobs({
        limit: 200
      });
      const queueSummary = getQueuedJobSummary();
      const recoverable = listRecoverableJobs();

      console.log(`Debug summary:`);
      console.log(`  Stored jobs: ${jobs.length}`);
      console.log(`  Queue queued: ${queueSummary.queued}`);
      console.log(`  Queue running: ${queueSummary.running}`);
      console.log(`  Queue paused: ${queueSummary.paused}`);
      console.log(`  Recoverable jobs: ${recoverable.length}`);
    });

  debug
    .command("job <jobId>")
    .description("Print a compact job debug view")
    .action((jobId) => {
      const detail = getStoredJobDetail({
        jobId: String(jobId)
      });
      if (!detail) {
        throw new Error(`Unknown job: ${jobId}`);
      }

      for (const line of formatStoredJobDebugLines(detail)) {
        console.log(line);
      }
    });

  debug
    .command("queue <queueId>")
    .description("Print a compact queue debug view")
    .action((queueId) => {
      const queuedJob = getQueuedJob({
        queueId: String(queueId)
      });
      if (!queuedJob) {
        throw new Error(`Unknown queue item: ${queueId}`);
      }

      for (const line of formatQueuedJobDebugLines(queuedJob)) {
        console.log(line);
      }
    });

  const storage = program
    .command("storage")
    .description("Inspect and maintain the local job database");

  storage
    .command("maintain")
    .description("Show local storage stats and optionally vacuum the database")
    .option("--vacuum", "Run VACUUM after collecting the storage summary")
    .action((options) => {
      const summary = maintainJobStore({
        vacuum: Boolean(options.vacuum)
      });
      console.log(`Storage summary:`);
      console.log(`  Database: ${summary.databasePath}`);
      console.log(`  Schema version: ${summary.schemaVersion}`);
      console.log(`  Jobs: ${summary.jobs}`);
      console.log(`  Steps: ${summary.steps}`);
      console.log(`  Artifacts: ${summary.artifacts}`);
      console.log(`  Events: ${summary.events}`);
      console.log(`  Pages: ${summary.pages}`);
      console.log(`  Freelist pages: ${summary.freelistPages}`);
      console.log(`  Vacuumed: ${summary.vacuumed ? "yes" : "no"}`);
      const health = assessStorageHealth(summary);
      console.log(`  Health: ${health.healthy ? "healthy" : "attention needed"}`);
      for (const warning of health.warnings) {
        console.log(`  Warning: ${warning}`);
      }
    });

  storage
    .command("cleanup")
    .description("Prune prompt-trace manifests without touching evidence artifacts")
    .requiredOption("--prompt-traces <path>", "Prompt trace manifest to clean up")
    .option(
      "--max-traces <number>",
      "Maximum prompt traces to keep in the manifest",
      (value) => parsePositiveInteger(value, "max-traces"),
      2000
    )
    .option("--dry-run", "Preview the cleanup without writing changes")
    .action((options) => {
      const summary = maintainPromptTraceRetention({
        tracePath: String(options.promptTraces),
        maxTraces: Number(options.maxTraces),
        dryRun: Boolean(options.dryRun)
      });

      console.log("Prompt trace cleanup:");
      console.log(`  Trace path: ${summary.tracePath}`);
      console.log(`  Max traces: ${summary.maxTraces}`);
      console.log(`  Before: ${summary.beforeCount}`);
      console.log(`  After: ${summary.afterCount}`);
      console.log(`  Removed: ${summary.removedCount}`);
      console.log(`  Dry run: ${summary.dryRun ? "yes" : "no"}`);
    });

  storage
    .command("backup")
    .description("Create a consistent local SQLite backup without uploading any data")
    .requiredOption("--output <path>", "Destination SQLite backup path")
    .action((options) => {
      const backup = backupJobStore({ outputPath: String(options.output) });
      console.log("Local storage backup created.");
      console.log(`  Database: ${backup.databasePath}`);
      console.log(`  Backup: ${backup.backupPath}`);
      console.log(`  Size: ${backup.sizeBytes} bytes`);
    });

  storage
    .command("restore")
    .description("Restore a local SQLite backup and create a safety backup of current state")
    .requiredOption("--input <path>", "Existing SQLite backup to restore")
    .option("--backup <path>", "Safety backup destination for the current database")
    .option("--force", "Confirm replacement of the current local database")
    .action((options) => {
      const restored = restoreJobStore({
        inputPath: String(options.input),
        backupPath: options.backup ? String(options.backup) : undefined,
        force: Boolean(options.force)
      });
      console.log("Local storage restore completed.");
      console.log(`  Database: ${restored.databasePath}`);
      console.log(`  Restored from: ${restored.restoredFrom}`);
      console.log(`  Safety backup: ${restored.safetyBackupPath ?? "not needed (no prior database)"}`);
    });

  storage
    .command("gate")
    .description("Run the final production-hardening readiness gate")
    .action(() => {
      const storageSummary = maintainJobStore({
        vacuum: false
      });
      const storageHealth = assessStorageHealth(storageSummary);
      const queueSummary = getQueuedJobSummary();
      const recoverableJobs = listRecoverableJobs({
        limit: 200
      }).length;
      const gate = evaluateProductionHardeningGate({
        storage: storageHealth,
        queue: queueSummary,
        recoverableJobs
      });

      for (const line of formatProductionHardeningGateLines(gate)) {
        console.log(line);
      }
    });

  program
    .command("worker")
    .description("Run a local worker that processes queued jobs")
    .command("run")
    .description("Run the worker loop until the queue is empty or the process is interrupted")
    .option("--once", "Process at most one queued job and exit")
    .option(
      "--poll-interval-seconds <number>",
      "How long an idle worker waits before polling again",
      parseWorkerPollIntervalSeconds,
      15
    )
    .option(
      "--queue-lease-minutes <number>",
      "Queue lease TTL while a worker owns a queued job",
      (value) => parsePositiveInteger(value, "queue-lease-minutes"),
      15
    )
    .action(async (options) => {
      ensureLlmRuntimeEnvironment("worker run");
      const result = await new QueueWorkerTask({
        once: Boolean(options.once),
        pollIntervalSeconds: Number(options.pollIntervalSeconds),
        queueLeaseMinutes: Number(options.queueLeaseMinutes)
      }).run();

      console.log(`Worker run complete.`);
      console.log(`Worker ID: ${result.workerId}`);
      console.log(`Recovered queued jobs: ${result.recoveredJobs}`);
      console.log(`Processed queued jobs: ${result.processedJobs}`);
    });

  program
    .command("server")
    .description("Run the local management API and HTML dashboard")
    .command("run")
    .description("Start the local API and HTML dashboard")
    .option(
      "--host <host>",
      "Loopback host to bind (127.0.0.1 or ::1; network hosts are refused)",
      (value) => requireLoopbackManagementHost(String(value)),
      "127.0.0.1"
    )
    .option(
      "--port <number>",
      "Port to bind",
      (value) => parsePositiveInteger(value, "port"),
      4317
    )
    .action(async (options) => {
      const server = createManagementServer();
      const host = requireLoopbackManagementHost(String(options.host));
      const port = Number(options.port);
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => resolve());
      });

      console.log(`Management server running.`);
      console.log(`URL: ${formatManagementServerUrl(host, port)}`);

      await new Promise<void>(() => {
        // Keep the process alive until it is interrupted.
      });
    });

  await program.parseAsync(normalizeCliArgv(process.argv));
}

main().catch((error: unknown) => {
  // check runs inside other people's projects, so a failed run must not leave a .data folder there.
  if (process.argv[2] !== "check") {
    logStructured("cli", error instanceof Error ? error.message : String(error), "error", {
      stack: error instanceof Error ? error.stack ?? null : null
    });
  }
  console.error(formatCliErrorMessage(error));
  process.exitCode = 1;
});
