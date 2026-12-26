# ARCA

A home battery reports a fault. Does it really need to come back?

A battery with a missing fan and a battery with a failing power module can both run hot. The first may only need a fan fitted at home. Bringing the whole battery back for that repair would be an expensive mistake.

ARCA shows the readings, proposes the next safe step and checks whether the fault cleared. You can work as operations or as the technician. Every battery, reading, person and action is simulated. **Not a Base product.**

![ARCA showing a heat alarm in Katy, the empty fan bay and a proposed visit for six homes with the same problem](docs/demo/arca.png)

## Try it

**[Open the live site](https://arca-battery.vercel.app)**. It needs no account, and each browser keeps its own progress.

To run it yourself, use Node.js 22 or newer. The site needs no account, credentials or external services.

```bash
npm ci
npm run dashboard
```

Open [localhost:4173](http://localhost:4173). **Start over** clears your run.

- Open **Overheating, no fans fitted**. Inspect one home or schedule visits for all six. Switch to **Technician** to see what to bring and what to check.
- Try **Keeps restarting** for a remote fix. Open **One power module overheating** to see why a restart is blocked.
- If a technician confirms a failure, select **Hardware has failed** and add a note. Operations and engineering must approve that return separately. Decline puts the case on hold until engineering resumes it.
- **Work through all of them** simulates the remaining decisions and visits. If you have holds, ARCA asks before resuming them. Your earlier decisions still count.

## How it decides

1. Compare the fault packet with safety limits, installation checks, firmware versions and communication history. Look for a fan drawing high current while barely turning, a power module much hotter than its neighbors, or cells heating unevenly.
2. Choose a step from a fixed playbook. A heat warning, an unknown cause or low confidence blocks remote restarts and updates. An engineer must approve any update, and the version must be on the signed list.
3. Check the battery again. A report of a successful fix cannot clear a fault on its own. If the fault persists, operations gets the case back.
4. Require on-site confirmation before a return, even for a safety alarm. Each return needs two different people. In the simulation, one visitor can play both roles.

The [engine guide](docs/field-rca/response-agent.md) explains the checks and the [data dictionary](data_input/DATA_DICTIONARY.md) describes the synthetic fleet.

## Try the Claude planner locally

Run `npm run plan:local -- RCA-0006` to inspect a simulated case without approving any actions. Choose any case from RCA-0001 through RCA-0047. Without a key, the command shows the playbook.

To ask Claude for an initial plan, set `ANTHROPIC_API_KEY` in your shell or untracked `.env` and run the same command. It sends one request to Anthropic with synthetic observations and a diagnosis for that case. API charges may apply. Override the default `claude-sonnet-4-6` with `ANTHROPIC_MODEL` if needed.

The command prints the plan source, approval requirements and any policy denials. Invalid responses and request failures fall back to the playbook. The website and fleet report always use the playbook, even with a key configured.

## Results and limits

The pack contains 48 inventory units, including ten without faults, plus nine test cases. A fresh automatic run works through all 47 reported faults.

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

- **Carlos Rojas** built the response engine, simulator, approvals, verification and scorecard. He rebuilt this fork as a single browser workspace and extended the hardware checks and technician workflow.
- **Maria Cruz** built the original login, fleet, case and technician pages and dashboard server.
- **Megan Zhong** built the telemetry pack, detectors and triage.

The [original hackathon demo](docs/demo/arca-demo.mp4) shows the earlier interface. [Hackathon notes](docs/hackathon/) are historical.

MIT. Barlow and Barlow Semi Condensed are bundled under the [SIL Open Font License](public/fonts/OFL.txt).
