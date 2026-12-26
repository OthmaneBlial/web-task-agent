# Changelog

This file is intentionally lightweight.

## Unreleased

## 0.6.1 — 2026-12-26

- Published to npm: `npx web-task-agent check report.md` works without Git or a build.
- Live research now defaults to `claude-sonnet-5-6`, because the previous default model was retired. It uses Anthropic SDK 1.x, no longer sends `temperature`, leaves room for the model to think, and works with `ANTHROPIC_BASE_URL` left blank.
- Updated `dotenv` to 18, the MCP test client, type packages and two GitHub Actions.

## 0.6.0 — 2026-12-26

- Added `web-task-agent check <report>`: opens every link a Markdown report cites and shows whether the page contains the quotes, numbers, dates and names credited to it. Verdicts are FOUND, PARTIAL, NOT FOUND and UNREADABLE. It needs no API key and uses no AI model.
- Added `--html`, `--json`, `--markdown`, `--receipt`, `--fail-on`, `--page` and `--browser` to `check`, a labelled evaluation (`npm run evaluate:check`) and its [published results](evaluation/check/RESULTS.md).
- Added a browser playground, a full sample result, a `check-report` skill for Claude Code and Codex, and an `action.yml` that writes problems to the job summary.
- `check` no longer creates a `.data` folder in the current directory when a run fails.
- Gave every public page one visual identity and rewrote the README and homepage around checking reports.
- Added a `prepare` script so `npx github:OthmaneBlial/web-task-agent` works without an npm release.
- Updated `ws` and `zod` to versions without known advisories.
- Repositioned the public entry point around offline Decision Receipt verification, aligned the no-clone `v0.5.1` first run, and replaced workflow-volume hero metrics with integrity, evidence, contradiction, and diff proof.
- Extracted the dependency-free Decision Receipt core, v1 JSON Schema, migration, compatibility matrix, examples, and conformance runners from the CLI monolith.
- Added a 100% local browser verifier for folders and bounded ZIPs, exact tamper diagnosis, source freshness, claim-to-snapshot inspection, five-signal decision diffs, offline fixtures, and privacy-minimized JSON reports.
- Added the dependency-free `decision-receipt` executable, clean-install Node 20/22/24 matrices, and tokenless npm OIDC publishing workflow with exact-tarball verification.
- Added two authentic, privacy-bounded Browser Use and GPT Researcher imports, strict adapters, a four-tool local MCP server, and verified receipts that retain engine limits.
- Added mandatory breaking-schema RFCs, maintainer/release rules, an independent-security-review brief, a consented external-validation protocol, and an empty-by-design opt-in receipt gallery.
- Added a reproducible reviewer-value study kit with counterbalanced Markdown/receipt cases, exact controlled tampering, privacy-bounded response validation, fixture exclusion, and descriptive no-hype aggregation.
- Added the static Reviewer Evidence Lab with per-trial timing, embedded bounded ZIPs, anonymous JSON export, responsive keyboard-accessible UI, and no telemetry, persistence, or submission endpoint.
- Added a lightweight package-level `mcp serve` entrypoint that avoids loading the research runtime, schema-validated official MCP registry metadata, clean-tarball client proof, and a pinned checksum-verified GitHub OIDC publication step that runs only after the npm version is public.
- Added a consent-gated manual handoff from the local Reviewer Evidence Lab to a dedicated public result form, with explicit GitHub account-linkage warnings and regression tests proving the page never submits or uploads the response.
- Added an executable six-surface security-review baseline with drift-checked evidence anchors, a focused regression command, and a safe public attestation form that keeps vulnerability details in private advisories.
- Added a credential-free npm publication preflight that locks the tokenless OIDC contract, probes exact public versions without authenticating, and documents the mandatory bootstrap-then-version-bump sequence.
- Added a telemetry-free 60-second tamper challenge that runs the real local verifier against the public falsified fixture, names the exact changed file, and hands off to the full verifier without uploading a result.

## 0.5.1 — 2026-08-26

- Completed the previous P0–P4 productization roadmap: Decision Receipt verification/diffing, golden paths, public first success, trust model, evaluation scorecard, contribution loop, provider-neutral import, optional signing, and release provenance.
- Added three curated golden paths: [Decision Change Review](examples/golden-paths/decision-change-review/), [Competitor Map](examples/golden-paths/competitor-map/), and [Launch Risk Review](examples/golden-paths/launch-risk-review/). Each path links a runnable workflow to an inspectable receipt and explicit invalidation conditions.
- Added a tag-only public release workflow that attaches a versioned tarball, `SHA256SUMS`, and build-provenance attestation after a clean first-success install; documented the trust model and release evidence.
- Added an eight-case deterministic receipt scorecard with four adversarial policy fixtures, explicit denominators, and documented limits against benchmark inflation.
- Added contribution issue forms, three reproducible case studies, and privacy-safe activation measures so feedback becomes fixtures, tests, or focused pull requests.
- Added a provider-neutral `receipt import` boundary, a checked-in interoperability fixture, and optional Ed25519 operator signatures with offline verification.
- Seeded three scoped starter issues for receipt review, adversarial fixtures, and bounded workflow proposals.

## 0.4.0 — 2026-08-26

- Added a visual, standalone `receipt.html` to every deterministic demo: decision, supporting evidence, invalidation conditions, source cards, and the smallest next validation in one portable handoff.
- Published the featured receipt in the static site and reshaped the README around proof before setup instead of a large hero image.
- Added an explicit strict `typecheck` command, shared editor settings, and CI coverage for the static quality gate.

## 0.3.4 — 2026-08-26

- Denied source hostnames that resolve to private, reserved, documentation, or otherwise unsafe addresses before robots lookup or browser navigation.
- Kept the local management dashboard on loopback hosts only, bounded JSON control payloads, and returned actionable client errors for malformed requests.
- Added an installable, documented `.env.example` and reduced CI token permissions to read-only repository contents.

## 0.3.3 — 2026-08-26

- Published the scoped GitHub Packages mirror `@othmaneblial/web-task-agent` from a repository-owned manual workflow using the ephemeral GitHub Actions token.
- Documented the GitHub Packages authentication requirement so the install command is explicit about the required `read:packages` token scope.

## 0.3.2 — 2026-08-26

- Included the decision-pack runtime in the published npm tarball, fixing a missing `dist/packs` module at CLI startup.
- Added a tarball-content check for the CLI, demos, packs, server, tasks, and workflows required by the public command.
- Reworked the README opening around the inspectable decision package rather than a large product screenshot.

## 0.3.1 — 2026-08-26

- Fixed the published `web-task-agent` executable by preserving its Node shebang through TypeScript compilation.
- Added a package-bin test that prevents future release tarballs from installing a non-executable CLI.

## 0.3.0 — 2026-08-26

- Added five deterministic, source-linked receipts for launch readiness, competitor mapping, GitHub feedback, technical article claims, and app-review opportunities.
- Expanded the public demo gallery to eight receipts, each with a decision, limits, next validation, and three accessible sources.
- Added a repository Discussion for workflow ideas, reviewable receipts, and first-run questions.

## 0.2.0 — 2026-08-26

- Added 240 executable catalog workflows, filters, generated examples, and catalog tests.
- Added deterministic, source-linked demo packages that work without an API key or browser session.
- Added public-release foundation: MIT license, security policy, support policy, code of conduct, issue forms, Dependabot, and npm package metadata.
- Added a no-key installer path for demos and local commands.
- Added job recovery reports with a recommended next command, performance budget checks, and prompt-trace cleanup retention.
- Added five review-gated decision packs plus dry-run previews that show per-step and aggregate work bounds before writing or launching anything.
- Added local Markdown, JSON, and CSV job exports, redaction previews, and source/conclusion comparisons between runs.
- Added responsible source acquisition controls: public-target policy, `robots.txt` signals, per-domain pacing, redirect quarantine, and page-instruction detection.
- Added a local-data contract, safe SQLite backup/restore, and a reproducible release preflight checklist.
- Added proposal validation for decision, source, query, deliverable, risk, freshness, and work-cost contracts before review.
- Added a public documentation site and repository launch assets.

## Process

- Add one short bullet for any user-visible behavior change.
- Keep entries short enough that they are easy to maintain during normal work.
- Group closely related changes under the same unreleased section until the next release point is obvious.
