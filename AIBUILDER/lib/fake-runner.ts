import { getWorkflow, getRun, createRun, updateRun, setStepRuns, getStepRuns, DEMO_USERS } from "./fake-db";
import type { StepRun, TriggerType, WorkflowRun, Role } from "./types";

type Listener = (payload: unknown) => void;
const listeners = new Map<string, Set<Listener>>();

function emit(runId: string, payload: unknown) {
  listeners.get(runId)?.forEach((fn) => fn(payload));
}

export function subscribeRun(runId: string, listener: Listener) {
  if (!listeners.has(runId)) listeners.set(runId, new Set());
  listeners.get(runId)!.add(listener);
  const initial = getStepRuns(runId);
  if (initial.length) setTimeout(() => listener({ type: "snapshot", runId, steps: initial, run: getRun(runId) }), 0);
  return () => listeners.get(runId)?.delete(listener);
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function startFakeRun(
  workflowId: string,
  userId: string,
  options?: { trigger?: TriggerType; payload?: unknown }
) {
  const workflow = getWorkflow(workflowId);
  const user = DEMO_USERS.find((u) => u.id === userId);

  if (!workflow || !user || workflow.orgId !== user.orgId || !["owner", "editor"].includes(user.role)) {
    return { ok: false, error: "Forbidden: user is not an owner/editor in this workflow organization." };
  }

  const runId = `run-${Date.now()}`;
  const run: WorkflowRun = {
    id: runId,
    workflowId,
    orgId: workflow.orgId,
    status: "queued",
    startedAt: new Date().toISOString(),
    trigger: options?.trigger || "manual"
  };
  createRun(run);

  const initialSteps: StepRun[] = workflow.steps.map((step) => ({
    id: `sr-${runId}-${step.id}`,
    runId,
    stepId: step.id,
    stepType: step.type,
    status: "pending",
    attemptCount: 0,
    updatedAt: new Date().toISOString()
  }));
  setStepRuns(runId, initialSteps);
  void executeRun(runId, workflowId, options?.payload);

  return { ok: true, runId };
}

async function executeRun(runId: string, workflowId: string, payload?: unknown) {
  const workflow = getWorkflow(workflowId);
  if (!workflow) return;

  updateRun(runId, { status: "running" });
  emit(runId, { type: "run", run: getRun(runId) });

  for (const step of workflow.steps) {
    const current = getStepRuns(runId);
    const sr = current.find((x) => x.stepId === step.id);
    if (!sr) continue;

    updateRun(runId, { currentStepId: step.id, status: "running" });
    sr.status = "running";
    sr.attemptCount = 1;
    sr.input = payload ?? { previous: current.find((x) => x.status === "completed")?.output };
    sr.updatedAt = new Date().toISOString();
    emit(runId, { type: "step", stepRun: sr, run: getRun(runId) });

    await sleep(step.type === "llm_call" ? 1800 : 900);

    if (step.type === "approval_gate") {
      sr.status = "paused";
      sr.output = { message: step.config.approvalMessage || "Approval required." };
      sr.updatedAt = new Date().toISOString();
      updateRun(runId, { status: "paused", currentStepId: step.id });
      emit(runId, { type: "step", stepRun: sr, run: getRun(runId) });
      return;
    }

    if (step.type === "http_request") {
      try {
        const response = await fetch(step.config.url || "https://jsonplaceholder.typicode.com/todos/1");
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        sr.output = await response.json();
      } catch (error) {
        // Artificial retry: attempt #2.
        sr.attemptCount = 2;
        await sleep(500);
        sr.output = { id: 1, title: "fake enrichment after retry", retry: true, error: String(error) };
      }
    } else if (step.type === "llm_call") {
      sr.output = {
        label: "hot",
        text: "This lead looks highly promising.",
        provider: "stubbed-llm",
        artificialDelayMs: 1800
      };
    } else if (step.type === "conditional_branch") {
      const llm = current.find((x) => x.stepType === "llm_call")?.output as { label?: string } | undefined;
      const hot = llm?.label === "hot";
      sr.output = { condition: step.config.condition, result: hot, selectedPath: hot ? "notify" : "approval" };
      if (hot) {
        // Demo branch: mark approval as skipped so the workflow can complete.
        const approval = current.find((x) => x.stepType === "approval_gate");
        if (approval) approval.status = "skipped";
      }
    } else if (step.type === "db_write") {
      sr.output = { saved: true, table: step.config.table || "workflow_results", fakeRowId: `row-${Date.now()}` };
    } else if (step.type === "notify") {
      sr.output = { sent: true, channel: "fake-event-trigger", message: step.config.message || "Workflow notification." };
    } else {
      sr.output = { ok: true };
    }

    sr.status = "completed";
    sr.updatedAt = new Date().toISOString();
    emit(runId, { type: "step", stepRun: sr, run: getRun(runId) });
  }

  updateRun(runId, { status: "completed", finishedAt: new Date().toISOString(), currentStepId: undefined });
  emit(runId, { type: "run", run: getRun(runId) });
}

export function approveStep(runId: string, stepId: string, approverId: string) {
  const run = getRun(runId);
  const workflow = run ? getWorkflow(run.workflowId) : undefined;
  const approver = DEMO_USERS.find((u) => u.id === approverId);

  // Layer 1: organization isolation + membership.
  // Layer 2: only owner/editor may clear the gate.
  if (!run || !workflow || !approver || workflow.orgId !== approver.orgId || !["owner", "editor"].includes(approver.role)) {
    return { ok: false, error: "Forbidden: approver is not authorized for this organization's run." };
  }

  const sr = getStepRuns(runId).find((x) => x.stepId === stepId);
  if (!sr || sr.stepType !== "approval_gate" || sr.status !== "paused") {
    return { ok: false, error: "Approval gate is not currently awaiting approval." };
  }

  sr.status = "completed";
  sr.approvedBy = approver.id;
  sr.approvedAt = new Date().toISOString();
  sr.output = { approved: true, approvedBy: approver.name };
  sr.updatedAt = new Date().toISOString();

  updateRun(runId, { status: "running", currentStepId: undefined });
  emit(runId, { type: "step", stepRun: sr, run: getRun(runId) });

  const workflowStepIndex = workflow.steps.findIndex((s) => s.id === stepId);
  const nextSteps = workflow.steps.slice(workflowStepIndex + 1);
  void continueAfterApproval(runId, workflow.id, nextSteps);

  return { ok: true };
}

async function continueAfterApproval(runId: string, workflowId: string, nextSteps: typeof import("./types").WorkflowStep[]) {
  const workflow = getWorkflow(workflowId);
  if (!workflow) return;

  for (const step of nextSteps) {
    const current = getStepRuns(runId);
    const sr = current.find((x) => x.stepId === step.id);
    if (!sr || sr.status === "skipped") continue;

    sr.status = "running";
    sr.attemptCount = 1;
    sr.updatedAt = new Date().toISOString();
    updateRun(runId, { status: "running", currentStepId: step.id });
    emit(runId, { type: "step", stepRun: sr, run: getRun(runId) });
    await sleep(800);

    sr.output = step.type === "notify"
      ? { sent: true, channel: "fake-event-trigger", message: step.config.message || "Approved workflow completed." }
      : { ok: true };
    sr.status = "completed";
    sr.updatedAt = new Date().toISOString();
    emit(runId, { type: "step", stepRun: sr, run: getRun(runId) });
  }

  updateRun(runId, { status: "completed", finishedAt: new Date().toISOString(), currentStepId: undefined });
  emit(runId, { type: "run", run: getRun(runId) });
}