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
| **Visual DAG Designer** | Interactive `@xyflow/react` canvas with custom node cards, role/activity metadata, live run status, conditional edges, MiniMap, execution/canvas JSON tabs and an auto-generated activity schema catalog. Dragging nodes updates only `canvas`. |
| **Runner & Dual-Schema Form** | Starts a pinned run and renders `vendor-profile` / `risk-signoff` from `jsonSchema` + `uiSchema`. Includes high-risk, low-risk and invalid presets plus a **Simulate Mass-Assignment Attack** toggle. |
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
- `vendor-profile` v1 and `risk-signoff` v1 dual-schema forms
- `compliance.sanctions-screen` activity (`High Risk` → 85, otherwise 15)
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

### 1. Visual DAG — `execution` vs `canvas`

Open **Visual DAG Designer** and drag `intake_form`, `sanctions_check` or
`exec_approval`. The **Canvas JSON** tab changes while **Execution JSON** stays
byte-for-byte equivalent to the pinned engine graph. Node cards show node type,
form/activity metadata, assignee roles, retry policy and the live step status
for the selected run.

The **Activity Catalog** tab shows the auto-generated input/output JSON Schemas
for `compliance.sanctions-screen`.

### 2. Dual-Schema Form + Anti-Mass-Assignment

Open **Runner & Forms** and click **Start Vendor Onboarding Run**. Choose a
quick-fill preset:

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
                        # redactor, expression evaluator, tenant-scoped store
  meridian/
    contracts.ts        # MIT-attributed Meridian document contracts
    adapter.ts          # toReactFlow / fromReactFlow
  components/
    TopStudioHeader.tsx
    WorkflowDesigner.tsx
    WorkflowNodeCard.tsx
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