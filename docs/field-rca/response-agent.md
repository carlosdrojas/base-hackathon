# ARCA response engine

This guide describes the browser workspace and the Node tests in this fork. All data and actions are simulated.

## Data boundary

The Node build reads the synthetic CSV files and signed firmware list in `data_input/`. The original demo seed supplies role identities and technician skills. `src/sim/core-pack.ts` joins by serial number and maps scenario labels to simulator responses. It strips scenario and expected-answer columns from the packet rows used for diagnosis. Events contain only the event, edge and time. The browser bundle includes simulator behavior and grading data, so a visitor can inspect them in source. This is a local simulation with no server trust boundary.

The detector receives observed readings. The planner sees the diagnosis, device status, action history and signed versions. The UI renders observations and the current engine step. The battery drawing always shows readings at the time of the fault. The simulator can verify whether a fault cleared but does not produce a second set of analog measurements.

## Decisions

- The fan rule checks drive of at least 30%, speed below 100 rpm and current of at least 0.8 A on the same fan. This separates a stall from an unpowered fan.
- The module rule checks whether the hottest of three readings is at least 15°C above the next hottest. Common heating alone cannot trigger it.
- A cell spread above 8°C is a safety warning. These comparisons live in `src/field-rca/detectors/thresholds.ts`. They are assumptions for this synthetic pack.
- The original detector snapshot called nine packets fault-free. The packet tests explicitly check the four fan stalls, three hot modules and two uneven packs against the new rules. The CSV and outcome key are unchanged.
- The planner sends suspected hardware faults directly to inspection. Unknown or low-confidence cases may collect logs and test connections. Heat warnings block remote actuation. The policy checks proposed steps, each approving user and execution. The interface queries the same rules to explain locks without inventing a refused action.
- A decline pauses the active step with its actor and reason. Engineering can resume it. Earlier signatures remain attached to that step.

## Visits and returns

Operations groups observations by problem, follow-up and current step, including signature state. Only matching visits and read-only checks can be approved together. Every case gets its own authorization and event. The technician queue puts heat warnings first.

A technician can report a fix, a different finding or an incomplete visit. The simulator and verifier check the result. An unsuccessful repair or changed non-hardware finding schedules a new decision for operations. A failed repair alone cannot enable a return. An incomplete visit records the reason and needs fresh approval. Findings and notes stay on the timeline.

A return requires a completed inspection that confirms failure and leaves the fault unresolved. This also applies to safety cases. Operations and engineering sign separately with different identities. After both signatures, the simulation completes pickup, checks the replacement and records engineer review. The same review closes other verified cases. The roles are simulated identities, not authenticated accounts.

## Replay and scoring

The browser saves a versioned decision history in local storage alongside the selected case, view and checklist progress. Reopening runs the decisions through a fresh engine with the recorded times. Invalid saves fall back to a fresh fleet. Start over replaces the saved run. Automatic processing records simulated approvals and technician reports and stops at resolution. The workspace asks before it resumes held cases.

The scorecard compares outcomes only after resolution. It distinguishes no visit, on-site work and returns. The headline and table use the current run. Manual reports can change the result, including causing an unnecessary return. Run `npm run report:faults` to reproduce the automatic baseline documented in the README.

## Optional local planning

The Node command in `src/response/plan-local.ts` injects a Claude planner for one initial case. The browser, automatic report, other cases and re-plans keep the fixed playbook. The command stops after ingestion and never supplies approvals.

Claude receives detector evidence, fault codes, firmware, connectivity, the remote restriction and the signed target. The tool schema limits each step to a catalog action, rationale and expected effect. Local validation requires a technician fallback and rejects duplicates and premature recovery. The shared engine supplies the signed target, derives permissions, applies the policy gate and records blocked steps. Only the normal inspection and approval workflow can authorize a return.
