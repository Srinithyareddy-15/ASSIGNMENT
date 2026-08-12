# AgentFlow — AI Agent Workflow Builder

A fast, frontend-first implementation of the timed AI Agent Workflow Builder assignment.

## What is implemented now

- Next.js App Router + TypeScript
- Workflow builder UI
- Six requested step types:
  - `llm_call`
  - `http_request`
  - `db_write`
  - `notify`
  - `conditional_branch`
  - `approval_gate`
- Manual trigger
- Webhook trigger
- Fake auth/org context with two organizations
- Owner/editor/viewer roles
- Cross-org checks at the fake API/runner boundary
- Owner-only enforcement for DB Write / Notify
- Approval gate with owner/editor enforcement
- Quota indicator
- Retry behavior for HTTP request
- Live step updates using Server-Sent Events (SSE)
- Fake LLM response with an artificial delay
- Hasura-ready GraphQL contract notes
- Backend swap points documented

## Run locally

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Demo scenario

The default screen opens as Org A owner.

1. Open `Lead Research Agent`.
2. Click **Run**.
3. Watch the live step status change without refreshing.
4. The approval gate pauses the run.
5. Click **Approve & continue**.
6. The remaining step completes.
7. Click **Webhook test** to demonstrate the second trigger.
8. Switch the organization selector to **Beta Labs · viewer**.
9. The Run buttons disappear and Org A workflows are not returned by `/api/workflows?orgId=org-b`.

### Demo users

- Org A owner: `user-a`
- Org A editor: `user-a-editor`
- Org A viewer: `user-a-viewer`
- Org B viewer: `user-b`
- Org B owner: `user-b-owner`

The UI currently uses a demo org switcher instead of real Nhost login.

## Important assignment mapping

| Assignment requirement | This frontend |
|---|---|
| React/Next.js | Next.js App Router |
| Auth via Nhost | Fake auth boundary; swap point documented |
| Org context | `activeOrgId` + demo users |
| Workflow builder | `components/Dashboard.tsx` |
| Manual run | `/api/runs` |
| Webhook | `/api/webhook/[workflowId]` |
| Live subscription | `/api/runs/[runId]/stream` SSE; replace with Hasura subscription |
| Approval | `/api/approve` |
| LLM | Stubbed call with artificial delay |
| HTTP | Real GET to JSONPlaceholder with retry |
| Quota | Demo org usage indicator |
| Layer 1 security | Org membership + role checks in runner |
| Layer 2 security | Owner/editor approval and owner-only step creation |
| GraphQL | `lib/graphql.ts` documents production contract |

## Production Hasura/Nhost migration

Replace the fake REST functions with GraphQL operations:

### Query

```graphql
query WorkflowsByOrg($orgId: uuid!) {
  workflows(
    where: { org_id: { _eq: $orgId } }
    order_by: { updated_at: desc }
  ) {
    id
    name
    description
    active
    workflow_steps(order_by: { position: asc }) {
      id
      position
      type
      name
      config
    }
    workflow_triggers {
      id
      type
      enabled
      config
    }
    workflow_runs(limit: 1, order_by: { started_at: desc }) {
      id
      status
      started_at
      finished_at
    }
  }
}
```

### Run

```graphql
mutation TriggerWorkflowRun($workflowId: uuid!) {
  triggerWorkflowRun(workflow_id: $workflowId) {
    run_id
    status
  }
}
```

### Approval

```graphql
mutation ApproveStep($runId: uuid!, $stepId: uuid!) {
  approveStep(run_id: $runId, step_id: $stepId) {
    run_id
    status
  }
}
```

### Live subscription

```graphql
subscription StepRuns($runId: uuid!) {
  step_runs(
    where: { run_id: { _eq: $runId } }
    order_by: { updated_at: asc }
  ) {
    id
    step_id
    step_type
    status
    input
    output
    error
    attempt_count
    approved_by
    approved_at
    updated_at
  }
}
```

## Suggested PostgreSQL schema

```sql
create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  calls_used integer not null default 0,
  calls_allowed integer not null default 1000,
  period_start date not null default current_date
);

create table org_members (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null,
  role text not null check (role in ('owner','editor','viewer')),
  unique(org_id, user_id)
);

create table workflows (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  description text default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table workflow_steps (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references workflows(id) on delete cascade,
  position integer not null,
  type text not null,
  name text not null,
  config jsonb not null default '{}'::jsonb
);

create table workflow_triggers (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references workflows(id) on delete cascade,
  type text not null,
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb
);

create table workflow_runs (
  id uuid primary key default gen_random_uuid(),
  workflow_id uuid not null references workflows(id) on delete cascade,
  org_id uuid not null references organizations(id) on delete cascade,
  status text not null check (status in ('queued','running','paused','completed','failed')),
  trigger_type text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  current_step_id uuid
);

create table step_runs (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references workflow_runs(id) on delete cascade,
  step_id uuid not null references workflow_steps(id) on delete cascade,
  step_type text not null,
  status text not null,
  input jsonb,
  output jsonb,
  error text,
  attempt_count integer not null default 0,
  approved_by uuid,
  approved_at timestamptz,
  updated_at timestamptz not null default now()
);
```

## Hasura permission strategy

Do not trust the role alone.

For every workflow/step/run read or write permission, join through `org_members` using Hasura session variables:

```text
org_members.user_id = X-Hasura-User-Id
org_members.org_id = workflows.org_id
```

Then apply role rules:

- owner: full control
- editor: workflow/step CRUD + trigger runs, no membership management
- viewer: read only

For the second layer:

- `db_write`, `notify`, and webhook-trigger creation are owner-only.
- `approveStep` must perform a server-side membership lookup and role check inside the Action handler before resuming a paused run.

## Action handler production shape

`triggerWorkflowRun(workflow_id)`:

1. Read authenticated user ID from Hasura session.
2. Find workflow + organization.
3. Verify caller is owner/editor in that organization.
4. Lock/check quota.
5. Insert `workflow_runs`.
6. Insert `step_runs`.
7. Execute steps in order.
8. Retry external calls at least once.
9. Pause at `approval_gate`.
10. Emit updates by updating `step_runs`.
11. Increment quota only after successful completion.

`approveStep(run_id, step_id)`:

1. Read Hasura session user ID.
2. Load run → workflow → organization.
3. Verify approver belongs to the same org.
4. Verify role is owner/editor.
5. Verify the target step is a paused approval gate.
6. Set `approved_by`, `approved_at`.
7. Resume execution from the next step.

## Note about the fake APIs

The fake API layer is deliberately small so the UI can be completed quickly. It is **not** intended as the final security boundary.

For the actual submission, move authorization and execution to Hasura Actions / server functions, use Nhost auth JWT claims, and enable Hasura row/column permissions. The frontend should never receive or use the Hasura admin secret.

## Recommended next backend files

```text
backend/
  actions/
    triggerWorkflowRun/
      handler.ts
    approveStep/
      handler.ts
  functions/
    scheduledWorkflowRunner.ts
    eventWorkflowRunner.ts
  sql/
    001_schema.sql
    002_indexes.sql
    003_usage_view.sql
  hasura/
    metadata/
    migrations/
```
