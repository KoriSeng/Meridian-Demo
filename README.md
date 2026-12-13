# Meridian Studio — Interactive Meridian Showcase

**Meridian Studio** is a standalone React + TypeScript + Vite showcase for
[Meridian](https://github.com/KoriSeng/Meridian), the headless OIDC-agnostic
workflow and dual-schema form engine for .NET 10, PostgreSQL 18 and RabbitMQ.

It ships with **two transports behind one UI**:

- **Offline Demo (default):** a 100% in-browser simulation of Meridian's exact
  HTTP contracts, seeded `vendor-onboarding` workflow, dual-schema forms,
  sanctions activity, RBAC redaction, tenant isolation and audit trail. No
  Docker, PostgreSQL, RabbitMQ or backend of any kind is required.
- **Live API:** the same UI calls a running `Meridian.Host.AllInOne` through the
  exact `/api/v1` routes, with dev-stub JWT personas.

The engine-owned `execution` graph and designer-owned `canvas` document are
kept strictly separate, using the MIT-licensed contracts and React Flow adapter
from Meridian's `packages/designer-reactflow`.

## Feature Tour

| Area | What it demonstrates |
| :--- | :--- |
| **Visual DAG Designer** | UE5 Blueprint-style three-pane editor: searchable node palette (Human Forms + Activities), drag/drop and right-click spawning, ▷ exec-pin wiring, typed data pins, Blueprint Details inspector, client-side DAG compiler with diagnostics tray, Undo/Redo, Auto-Layout, Save Draft and **Publish & Run**. The engine-owned `execution` graph stays separate from the designer-owned `canvas`. |
| **Runner & Dual-Schema Form** | Starts a run on any published workflow version (`v1`, `v2`, …) with the selected version pinned on every run. Renders `vendor-profile`, `risk-signoff` or `compliance-review` from `jsonSchema` + `uiSchema`. Includes high-risk, low-risk and invalid presets plus a **Simulate Mass-Assignment Attack** toggle. |
| **RBAC Redaction & RLS Inspector** | Reads the same submission as all three personas to show `taxId` redacted, revealed, and hidden by tenant isolation. |
| **Audit & Trace Timeline** | Chronological append-only events (`RunCreated`, `FormSubmitted`, `SanitizedFieldsStripped`, `ActivitySucceeded`, `EdgeEvaluated`, `StepSuspended`, `RunCompleted`, …) with W3C `traceparent` badges and collapsible payloads. |

The top bar also provides the **Offline Demo / Live API** switcher, a live
`/health` indicator, the persona switcher with tenant/subject/role badges, and
a decoded JWT claims drawer.

## Quickstart — Offline Demo (zero dependencies)

```bash
npm install
npm run dev
```

Open the printed local URL (normally `http://localhost:5173`). The app starts
in **Offline Demo** mode and seeds the same sample as Meridian's AllInOne host:

- `vendor-onboarding` v1: `intake_form → sanctions_check → exec_approval`
  when `steps.sanctions_check.output.riskScore >= 70`
- `vendor-profile` v1, `risk-signoff` v1 and `compliance-review` v1
  dual-schema forms
- Four activities: `compliance.sanctions-screen`, `compliance.kyb-verify`,
  `notify.webhook`, `erp.provision-vendor`
- Personas `tenant-a:submitter`, `tenant-a:approver`, `tenant-b:admin`

## Live Backend Mode

In the [Meridian](https://github.com/KoriSeng/Meridian) repository, start the
infrastructure and AllInOne host:

```bash
docker compose -f deploy/docker-compose.yml up -d
dotnet run --project src/Meridian.Host.AllInOne
```

Then toggle **Live API** in Meridian Studio's top bar. The dev server proxies
`/api`, `/dev`, `/health` and `/.well-known` to
`VITE_MERIDIAN_API_URL || http://localhost:5000`.

To target another host, create `.env.local`:

```bash
VITE_MERIDIAN_API_URL=http://localhost:5000
```

If the backend is not running, the Live API health pill reports the failure and
an error toast explains how to recover. Switch back to **Offline Demo** to keep
exploring without infrastructure.

> Live mode uses the Development-only `POST /dev/token` endpoint to mint real
> RS256 JWTs for the three demo personas. Tenant B has no seeded workflow, so
> the designer falls back to the Tenant A sample catalog while runs and
> submissions remain fully tenant-isolated.

## Capability Walkthrough

### 1. UE5 Blueprint-Style Visual DAG — `execution` vs `canvas`

The **Visual DAG Designer** is a three-pane Blueprint editor:

- **Left — Blueprint Palette.** Search Human Forms (`vendor-profile`,
  `risk-signoff`, `compliance-review`, or a custom template) and Activities
  (`compliance.sanctions-screen`, `compliance.kyb-verify`, `notify.webhook`,
  `erp.provision-vendor`). Drag an item onto the canvas, or click it to spawn a
  uniquely-named snake_case node near the existing graph.
- **Center — React Flow canvas.** Every node has a colored header (cyan-blue for
  `human.form`, emerald for `activity`), a gold `ENTRY` pill on the entry node,
  white `▷` **exec pins** for control-flow wiring, and typed data pins. Activity
  input pins show whether they are bound in `inputMap`; activity output pins and
  human form output fields are generated from the catalog/form JSON Schemas.
  Nodes with compiler errors get a red ring and an error-count badge, and the
  selected run's step status appears as an overlay badge.
- **Right — Blueprint Details.** Click a node to edit its Node ID (safe rename
  rewrites `entryNodeId`, wires, canvas positions and downstream
  `steps.<oldId>.` references), set it as entry, duplicate/delete it, choose a
  form or activity, edit assignee-role pills, bind `inputMap` expressions using
  clickable upstream-output chips, and configure retry policy. Click a wire to
  edit its `when` expression with upstream variable chips and quick snippets
  (`>= 70`, `=== true`, `=== "approve"`, `&&`). Click empty canvas for graph
  summary, the entry-node selector and the control hints.

**Graph authoring** supports `onConnect` exec wiring (self-loops and duplicate
unconditional wires are rejected with an info toast), `Delete`/`Backspace`
removal (guarded while typing in inputs), and a searchable **right-click spawn
menu** at the exact flow coordinates. The toolbar provides:

- **Compile** with a live `Compiled OK` / `N Errors` badge. The collapsible
  **Compiler Results** tray mirrors Meridian's C# `WorkflowDagValidator`:
  entry/edge/self-loop checks, 3-color DFS cycle detection, BFS reachability,
  form/activity configuration validation, unmapped-input warnings, and
  unconditional-branch warnings. Click any diagnostic to select and center its
  node or edge.
- **Undo / Redo** (`Ctrl+Z` / `Ctrl+Y`, ignored while typing in inputs),
  **Auto-Layout** (topological left-to-right layers), **Reset** (restores the
  seeded v1 baseline), **Save Draft**, and **Publish & Run**.
- **Publish & Run** compiles first. Invalid graphs focus the Compiler Results
  tray and stay in the designer; valid graphs save a new version, publish it,
  switch to **Runner & Forms**, and immediately start a run pinned to that new
  version.

Dragging nodes or running Auto-Layout updates only `canvas.nodes` —
**Execution JSON** stays byte-for-byte equivalent to the pinned engine graph.
The **Activity Catalog** tab shows the auto-generated input/output JSON Schemas
for all four activities.

### 2. Dual-Schema Form + Anti-Mass-Assignment

Open **Runner & Forms**, choose a **Published version** (`v1`, `v2`, …) and click
**Start Run**. The run records that exact `definitionVersion`, proving version
pinning even after the Blueprint is edited and republished. Choose a quick-fill
preset:

- **High-Risk Vendor** (`High Risk Ltd`, `RU`) → risk score `85` → edge
  `riskScore >= 70` matches → run suspends at `exec_approval`.
- **Low-Risk Vendor** (`Acme Widgets`, `US`) → risk score `15` → edge does not
  match → run completes automatically.
- **Invalid Payload** → Draft 2020-12 validation returns an RFC 9457
  `ProblemDetails` with errors keyed by JSON Pointer (`/companyName`,
  `/countryCode`, `/taxId`).

Enable **Simulate Mass-Assignment Attack** before submitting. The raw payload
then contains `undeclaredEvil` and `internalRiskNotes`; the engine strips them
before validation/persistence and returns them in `strippedPaths`, with a
`SanitizedFieldsStripped` audit event.

At `exec_approval`, submitting as `tenant-a:submitter` produces a `403
Forbidden` ProblemDetails. Use the one-click **Switch to `tenant-a:approver`**
button to satisfy `assigneeRoles: ["risk.officer"]` and submit the risk sign-off.

### 3. RBAC Field Redaction + RLS Isolation

After submitting an intake, open **RBAC & RLS** and run the comparison. The
same `GET /api/v1/submissions/{id}` is evaluated as:

- `tenant-a:submitter` → `taxId: "[REDACTED]"`
- `tenant-a:approver` → full `taxId: "99-1234567"`
- `tenant-b:admin` → `404 Not Found (RLS Isolated)`

The runner's tenant-scoped run list is also empty for Tenant B, and querying
Tenant A's run id returns `404 Not Found` rather than leaking its existence.

### 4. Audit + `traceparent` Trace

Open **Audit & Trace** to inspect the append-only event stream. Each event has
an actor, roles, timestamp, W3C `traceparent` and a collapsible JSON payload.
The timeline includes `RunCreated`, `FormSubmitted`,
`SanitizedFieldsStripped`, `StepSucceeded`, `ActivitySucceeded`,
`EdgeEvaluated`, `StepSuspended` and `RunCompleted`.

## Project Structure

```text
src/
  api/
    types.ts            # Shared HTTP contracts + MeridianClient interface
    meridianClient.ts   # LiveMeridianClient (fetch) + client factory
    offlineEngine.ts    # OfflineMeridianClient, seeds, sanitizer, validator,
                        # redactor, safe expression evaluator, tenant-scoped store
  meridian/
    contracts.ts        # MIT-attributed Meridian document contracts
    adapter.ts          # toReactFlow / fromReactFlow
    dagValidator.ts     # Client-side WorkflowDagValidator + topological layout
    blueprint.ts        # Node id, rename/delete, upstream-output helpers
  components/
    TopStudioHeader.tsx
    WorkflowDesigner.tsx  # Three-pane Blueprint editor + compiler tray
    BlueprintPalette.tsx  # Searchable drag/click node palette
    WorkflowNodeCard.tsx  # UE5-style node, exec pins, typed data pins
    NodeDetailsPanel.tsx  # Details / JSON / Activity Catalog inspector
    RunnerPanel.tsx
    DualSchemaForm.tsx
    RbacInspector.tsx
    AuditTimeline.tsx
    JsonPanel.tsx
    StatusBadge.tsx
  lib/format.ts
  App.tsx
  main.tsx
  styles.css
```

## Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Vite dev server |
| `npm run typecheck` | `tsc --noEmit` with strict settings |
| `npm run build` | Typecheck and produce a production bundle |
| `npm run preview` | Preview the production bundle |

## License

MIT — see [LICENSE](LICENSE). The Meridian contracts/adapter are adapted from
[KoriSeng/Meridian](https://github.com/KoriSeng/Meridian)
`packages/designer-reactflow` (MIT).