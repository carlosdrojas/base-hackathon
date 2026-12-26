# ARCA in this fork

Edit this file directly. CLAUDE.md and GEMINI.md are symlinks.

## Current behavior

One static screen helps a visitor decide whether a simulated home battery needs to come back. Operations and Technician share the visitor's local fleet. There is no login or case API. The browser runs the same playbook, policy, simulator and verifier as Node. Every action is simulated. Keep the team credits and the “Not a Base product” disclaimer.

The 57 packets cover 48 inventory units and nine test cases. Ten inventory units are healthy. A fresh automatic run ends with 7 cleared, 2 remote fixes, 31 handled on site and 7 brought back. The outcome score is 40/47, with zero wrong or missed returns and seven unnecessary visits. Recompute after changes and explain any differences. Never tune for a target score.

## Commands

Use Node 22 or newer.

- `npm ci` installs dependencies.
- `npm run build` compiles TypeScript and bundles the site into `dist/site/`.
- `npm run dashboard` builds and serves the site at http://localhost:4173.
- `node dist/dashboard-server.js` serves the last build. The five retired paths redirect to the root, including the legacy health check at /login.
- `npm test` compiles and runs Node tests. Remove stale generated files in dist before testing deleted or renamed suites.
- `npm run report:faults` runs the browser workflow in Node and prints per-case and aggregate results.
- `npm run plan:local -- RCA-0006` previews an initial plan in Node. With ANTHROPIC_API_KEY it makes one billable Claude request. Keep claude-planner.ts and plan-local.ts out of the browser. Use mocks for verification.
- `npm start` runs the separate ERCOT MCP server over stdio after a build. See docs/ercot-mcp.md for credentials. Never print, log or commit .env values.

## Structure

- `public/` contains the page, styles and licensed local fonts. `src/ui/` renders the case list, drawing, actions, reports and results.
- `build.mjs` reads the pack in Node and bundles the browser entry with esbuild. Only serve `dist/site/`. Keep credentials, Node libraries, remote scripts and external font requests out of the site.
- `src/field-rca/detectors/` compares measurements. Thresholds and their assumptions live in thresholds.ts. The authored YAML playbooks and evidence logs are references for the Node report.
- `src/response/` contains the shared engine. session.ts groups cases, applies individual decisions, replays saved progress and drives the automatic run. Update its save version when decision semantics change. policy-gate.ts enforces authorization. scheduler.ts assigns visits and supplies checklists and kits.
- `src/sim/` loads synthetic inputs and simulates device responses. Keep scenario labels in the Node loader. Never consult hidden faults, answer fields or serial numbers to choose copy, diagnoses or plans. Use identifiers for joins only. Keep data_input and the original answers intact.
- `src/index.ts` and `src/ercot-client.ts` implement the standalone ERCOT MCP server. Keep the website independent.
- `docs/field-rca/response-agent.md` describes the running workflow. Other hackathon design notes describe the original project. Keep .local out of Git.

## Verification

Run a clean install, build, tests and fleet report. Use a real browser to check a remote fix, grouped visits, all technician outcomes, a held case across refresh, separate return signatures, automatic completion and reset. Check narrow layouts, dark mode, keyboard focus and console errors. Check legacy redirects and compare the browser tally to the report. Update the README screenshot when the workspace changes substantially.

Never allow remote restarts or firmware changes on safety, uncertain or unknown cases. Require a signed version and engineering approval for updates. Require a completed inspection with confirmed failed hardware and two distinct approvals for every return. Never batch returns.
