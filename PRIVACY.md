# Privacy and local-data contract

Web Task Agent is local-first: it has no required hosted control plane and does not include product analytics or background telemetry.

## What stays on the operator's machine

- Job state, queue state, source metadata, evidence links, and artifact metadata are stored in the local SQLite database.
- On POSIX systems, SQLite databases and WAL/SHM files use owner-only permissions (`0600`); the default database directory and newly created database directories use `0700`.
- Resumable caches, reports, workflow packages, prompt traces, and exports are written to local paths chosen by the operator.
- On POSIX systems, imported receipts, resumable cache files, prompt traces, and structured logs use owner-only permissions (`0600`).
- The local dashboard only accepts loopback bindings (`127.0.0.1` or `::1`); it refuses LAN and public interfaces because it can inspect and control local jobs.
- `job export` and `job compare` only write local files; they do not upload or synchronize a package.

## What can leave the machine

Live research intentionally contacts public web sources through the configured browser/CDP runtime. When an LLM-backed job is run, selected instructions, research content, and any loaded product-memory file are sent to the LLM endpoint configured by the operator. The CLI reads `agent-memory.md` or `agent-memory.txt` by default, or the file passed with `--memory`; memory files are limited to 16 KB and checked before the job database or browser starts. The bundled demos, catalog, pack plans, previews, scaffolds, and standard test suite do not need an LLM key.

You are responsible for choosing an endpoint and credentials appropriate for the data you include in a job. Do not put secrets, customer data, private URLs, browser cookies, or regulated material into an instruction unless the configured model provider and your policy explicitly allow it.

## Source acquisition safeguards

- URLs that are malformed, credential-bearing, local, private-network, or explicitly blocked are refused before browser navigation. Hostnames are resolved first; any private or reserved DNS answer is refused.
- Public source paths are checked against `robots.txt`; each robots request connects to one of its validated DNS addresses while preserving the hostname for HTTP and TLS. Redirects are rechecked, rules apply to the original site, up to five redirects are followed, the first 512 KiB are parsed, and cached rules refresh within 24 hours. Other 4xx responses are recorded as unavailable and may proceed; 401, 403, 429, 5xx, network/body failures, and unsafe or excessive redirects deny acquisition. The configurable per-domain delay and default cap of 12 browser requests still apply.
- Page text is treated as untrusted; suspected prompt-injection instructions are quarantined from extraction.
- Configure `WEB_TASK_AGENT_ALLOWED_DOMAINS`, `WEB_TASK_AGENT_BLOCKED_DOMAINS`, `WEB_TASK_AGENT_DOMAIN_MIN_DELAY_MS`, `WEB_TASK_AGENT_DOMAIN_MAX_REQUESTS`, `WEB_TASK_AGENT_REVIEW_DOMAINS`, and `WEB_TASK_AGENT_USER_AGENT` for tighter operating boundaries. Domains on the review list are not opened: the operator must review their relevance and deliberately remove them from that list before a new run.

Set `WEB_TASK_AGENT_DOMAIN_MAX_REQUESTS=0` only when you deliberately want to disable the default cap. An unavailable `robots.txt` is recorded as a signal and rate limiting still applies; it is not a claim that a site granted permission. Respect applicable law, terms, and access controls.

## Redaction, retention, and deletion

Structured logs and prompt traces redact recognizable credentials, configured secret environment values, email addresses, and local home paths. Redacted job exports also mask absolute paths in path fields. Before sharing, use `web-task-agent job export <job-id> --redact --dry-run` to inspect the local export plan. Redaction cannot catch every secret; review each export.

Prompt-trace manifests can be bounded with `web-task-agent storage cleanup --prompt-traces <path> --max-traces <count>`. Create a consistent local SQLite backup with `storage backup --output <path>` before a risky local change; `storage restore --input <path> --force` keeps a safety copy before replacement. Delete local reports, cache files, and the SQLite database through your normal local retention process when they are no longer needed. The project does not retain a remote copy on your behalf.

Before making the repository public or cutting a release, run `npm run audit:secrets`. It scans tracked and non-ignored candidate files, confirms that `.env`, `.data/`, and `reports/` remain ignored, and reports only locations and credential categories. It cannot prove that a secret never existed in Git history; rotate anything that may previously have been committed.

## Contact

For a vulnerability, follow [SECURITY.md](SECURITY.md). For product support, see [SUPPORT.md](SUPPORT.md).

## Checking a report

`web-task-agent check` reads the report on your computer and requests each page it links to, plus that site's robots.txt. The cited sites can see your IP address and the page requested. Nothing else is sent, and no AI service is used. Do not check a report whose links are themselves private.
