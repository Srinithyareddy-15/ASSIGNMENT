import type {
  DemoUser,
  Workflow,
  WorkflowInput,
  WorkflowRun,
  StepRun,
  WorkflowStep
} from "./types";

export const DEMO_USERS: DemoUser[] = [
  { id: "user-a", name: "Alex Owner", email: "alex@acme.test", orgId: "org-a", role: "owner" },
  { id: "user-a-editor", name: "Emma Editor", email: "emma@acme.test", orgId: "org-a", role: "editor" },
  { id: "user-a-viewer", name: "Victor Viewer", email: "victor@acme.test", orgId: "org-a", role: "viewer" },
  { id: "user-b", name: "Ben Viewer", email: "ben@beta.test", orgId: "org-b", role: "viewer" },
  { id: "user-b-owner", name: "Bella Owner", email: "bella@beta.test", orgId: "org-b", role: "owner" }
];

const workflows: Workflow[] = [
  {
    id: "wf-a",
    orgId: "org-a",
    name: "Lead Research Agent",
    description: "Research a lead, branch on sentiment, then require approval.",
    active: true,
    updatedAt: new Date().toISOString(),
    steps: [
      {
        id: "step-a-1",
        workflowId: "wf-a",
        position: 0,
        type: "llm_call",
        name: "Analyze lead",
        config: { prompt: "Analyze the lead and classify as hot, warm, or cold." }
      },
      {
        id: "step-a-2",
        workflowId: "wf-a",
        position: 1,
        type: "http_request",
        name: "Fetch enrichment",
        config: { url: "https://jsonplaceholder.typicode.com/todos/1", method: "GET" }
      },
      {
        id: "step-a-3",
        workflowId: "wf-a",
        position: 2,
        type: "conditional_branch",
        name: "Hot lead?",
        config: { condition: "output.label === 'hot'", truePath: "notify", falsePath: "approval" }
      },
      {
        id: "step-a-4",
        workflowId: "wf-a",
        position: 3,
        type: "approval_gate",
        name: "Manager approval",
        config: { approvalMessage: "Approve the enriched lead before continuing." }
      },
      {
        id: "step-a-5",
        workflowId: "wf-a",
        position: 4,
        type: "notify",
        name: "Notify team",
        config: { message: "Lead workflow completed." }
      }
    ],
    triggers: [
      { id: "tr-a-1", workflowId: "wf-a", type: "manual", enabled: true },
      { id: "tr-a-2", workflowId: "wf-a", type: "webhook", enabled: true, config: { path: "/api/webhook/wf-a" } }
    ],
    runs: []
  },
  {
    id: "wf-b",
    orgId: "org-b",
    name: "Beta Intake",
    description: "Simple intake workflow owned by Beta Labs.",
    active: true,
    updatedAt: new Date().toISOString(),
    steps: [
      {
        id: "step-b-1",
        workflowId: "wf-b",
        position: 0,
        type: "llm_call",
        name: "Summarize",
        config: { prompt: "Summarize the submitted text." }
      }
    ],
    triggers: [{ id: "tr-b-1", workflowId: "wf-b", type: "manual", enabled: true }],
    runs: []
  }
];

const runs = new Map<string, WorkflowRun>();
const stepRuns = new Map<string, StepRun[]>();

export function getWorkflowsForOrg(orgId: string) {
  return workflows
    .filter((w) => w.orgId === orgId)
    .map((w) => ({ ...w, runs: w.runs.slice(-5).reverse() }));
}

export function getWorkflow(id: string) {
  return workflows.find((w) => w.id === id);
}

export function createWorkflow(input: WorkflowInput) {
  const id = input.id || `wf-${Date.now()}`;
  const workflow: Workflow = {
    id,
    orgId: input.orgId,
    name: input.name,
    description: input.description,
    active: input.active,
    updatedAt: new Date().toISOString(),
    steps: input.steps.map((s, i) => ({ ...s, id: s.id || `step-${Date.now()}-${i}`, workflowId: id, position: i })),
    triggers: input.triggers.map((t, i) => ({ ...t, id: t.id || `trigger-${Date.now()}-${i}`, workflowId: id })),
    runs: []
  };
  const index = workflows.findIndex((w) => w.id === id);
  if (index >= 0) workflows[index] = workflow;
  else workflows.push(workflow);
  return workflow;
}

export function createRun(run: WorkflowRun) {
  runs.set(run.id, run);
  const workflow = getWorkflow(run.workflowId);
  workflow?.runs.push(run);
  return run;
}

export function updateRun(runId: string, patch: Partial<WorkflowRun>) {
  const run = runs.get(runId);
  if (!run) return undefined;
  Object.assign(run, patch);
  const workflow = getWorkflow(run.workflowId);
  const stored = workflow?.runs.find((r) => r.id === runId);
  if (stored) Object.assign(stored, patch);
  return run;
}

export function getRun(runId: string) {
  return runs.get(runId);
}

export function setStepRuns(runId: string, values: StepRun[]) {
  stepRuns.set(runId, values);
}

export function getStepRuns(runId: string) {
  return stepRuns.get(runId) || [];
}