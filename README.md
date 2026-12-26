# ARCA — Fleet Fault Operations Console

Operational triage, field dispatch, and deterministic policy-gate workbench for residential battery fleets.

When a home battery reports a fault, bringing the whole unit back unnecessarily is expensive — and sending a remote reboot or unsigned firmware update to an overheating unit is unsafe. ARCA ingests unit telemetry packets, runs deterministic fault detectors, enforces role- and safety-gated approvals, coordinates field technician parts manifests, and tracks systemic firmware clusters. Every battery, reading, person and action in the default seed pack is simulated. **Not a Base product.**

![ARCA Fleet Fault Operations Console showing the triage queue, engineering telemetry table, hardware schematic, role-gated approval console, and live policy gate matrix](docs/demo/arca.png)

## Try it

**[Open the live site](https://arca-battery.vercel.app)**. No account required; each browser saves its own session state locally.

To run locally, use Node.js 22 or newer (no credentials or external services needed):

```bash
npm ci
npm run dashboard
```

Open [localhost:4173](http://localhost:4173). Open **Validation** → **Reset Fleet to Seed** to start a fresh run.

### Core operational workflows

- **Triage & Incident Workbench:** Filter the queue by status (`Open`, `Urgent`, `Remote`, `Field`, `Return`, `Held`, `Resolved`), search by VIN / case ID / city / fault, and toggle **Group similar** to handle systemic clusters together or inspect individual units.
- **Telemetry & Detector Trace:** Inspect raw sensor readings against deterministic limits (`OK` / `WARN` / `TRIP`) alongside the hardware schematic, active fault flags, and the tabbed **Detector Trace** showing root cause class and confidence.
- **Live Fault Packet Intake (`+ Ingest Fault`):** Diagnose your own telemetry packet using the editable sensor form (with 5 fault presets) or paste raw JSON / 2-line CSV / `key=value` telemetry. ARCA previews the deterministic detector classification and policy-gate status in real time, then persists the live case into the active queue without distorting the synthetic benchmark scorecard.
- **Interactive Policy Gate & Role Enforcement:** Switch active operator roles (`Ops` · M. Alvarez, `Eng` · J. Park, `Tech`) in the header. Attempt an L3 firmware OTA as Operations or double-sign a return with the same role to see the real `policy-gate.ts` engine block and log the denial. Use the **Live Policy Gate Matrix** (`Test` buttons) on any case to probe Remote Reboot, Signed OTA, Unsigned OTA, Read-Only Query, and HQ Return rules directly.
- **Field Dispatch & Truck Load Manifest:** Switch to **Field Dispatch** to filter scheduled visits by technician, view the aggregated **Truck Load / Parts Manifest** across open work orders, verify repair checklists on site, or record confirmed hardware failures to trigger the mandatory 2-person (Ops + Eng) return authorization.
- **Patterns & Engineering Reports:** View fleet-wide fault clusters, firmware allow-list compliance, and auto-filed `BugReport` Markdown drafts (triggered automatically when ≥3 non-failed units on the same firmware share a firmware-owned root cause), with one-click Copy and `.md` download.
- **Exports & Validation:** Download RFC-4180 fleet status **CSV** from the header, export a field-ready **Work Order** Markdown brief from any case, or open **Validation** to inspect the synthetic pack benchmark scorecard and replay remaining pack cases.

## How it decides

1. Compare each fault packet against safety limits, installation checks, firmware allow-lists and communication history — detecting stalled fans (high current, low RPM), outlier power modules, uneven cell heating, CT polarity issues and gateway dropouts.
2. Select the next action from a deterministic playbook. Safety alarms (`L0`), unknown causes or low confidence block all remote actuation (read-only queries only). Firmware OTAs require Engineering approval (`L3`) and a signed allow-listed target.
3. Verify outcomes against fresh telemetry. A field report alone cannot clear an incident if the fault persists; operations gets the case back automatically.
4. Require confirmed on-site hardware failure and two distinct signers (Operations + Engineering) before authorizing any HQ return. Returns are never batched.

The [engine guide](docs/field-rca/response-agent.md) explains the checks and the [data dictionary](data_input/DATA_DICTIONARY.md) describes the synthetic fleet.

## Try the Claude planner locally

Run `npm run plan:local -- RCA-0006` to inspect a simulated case without approving any actions. Choose any case from RCA-0001 through RCA-0047. Without a key, the command shows the playbook.

To ask Claude for an initial plan, set `ANTHROPIC_API_KEY` in your shell or untracked `.env` and run the same command. It sends one request to Anthropic with synthetic observations and a diagnosis for that case. API charges may apply. Override the default `claude-sonnet-4-6` with `ANTHROPIC_MODEL` if needed.

The command prints the plan source, approval requirements and any policy denials. Invalid responses and request failures fall back to the playbook. The website and fleet report always use the playbook, even with a key configured.

## Results and limits

The synthetic seed pack contains 48 inventory units, including ten without faults, plus nine test cases. A fresh automatic replay works through all 47 reported faults (custom ingested packets are excluded from the answer-key scorecard).

| Outcome | Cases |
|---|---:|
| Cleared while monitored | 7 |
| Fixed remotely | 2 |
| Handled on site and kept at home | 31 |
| Brought back after a visit | 7 |

**40 of 47 cases ended as expected.** This measures the final outcome. It does not measure diagnosis accuracy. The scorecard compares each completed case with the supplied answer key. It recorded zero wrong returns and zero missed returns. All 40 batteries marked to stay in the field stayed there.

Technicians visited 38 homes. The key says seven visits were unnecessary. Five batteries raised false heat alarms. Two gateways went offline without enough evidence to justify a remote restart. ARCA required checks in both situations.

These results describe one synthetic pack. The temperature and fan thresholds are examples for this simulation. The simulator evaluates monitoring immediately and simulates pickup and final review. It cannot establish field performance, cost savings or repair times.

## Build and verify

```bash
npm run build
npm test
npm run report:faults
```

The build writes a self-contained static site to `dist/site/`. Serve that folder on a static host or run `node dist/dashboard-server.js` locally. The browser and Node tests use the same TypeScript engine. The report prints each case and the final scorecard.

The separate [ERCOT MCP server](docs/ercot-mcp.md) runs with `npm start` after a build. Only that tool needs ERCOT credentials.

## Team

The original project was built at the Base Power × AITX Talent Hackathon in Austin.

- **Carlos Rojas** built the response engine, simulator, approvals, verification, scorecard and Fleet Fault Operations Console.
- **Maria Cruz** built the original login, fleet, case and technician pages and dashboard server.
- **Megan Zhong** built the telemetry pack, detectors and triage.

The [original hackathon demo](docs/demo/arca-demo.mp4) shows the earlier interface. [Hackathon notes](docs/hackathon/) are historical.

MIT. Barlow and Barlow Semi Condensed are bundled under the [SIL Open Font License](public/fonts/OFL.txt).
