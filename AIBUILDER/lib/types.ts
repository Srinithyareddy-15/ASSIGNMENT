export type Role = "owner" | "editor" | "viewer";

export type StepType =
  | "llm_call"
  | "http_request"
  | "db_write"
  | "notify"
  | "conditional_branch"
  | "approval_gate";

export type TriggerType = "manual" | "webhook" | "scheduled" | "database_event";

export type RunStatus = "queued" | "running" | "paused" | "completed" | "failed";

export type StepStatus = "pending" | "running" | "paused" | "completed" | "failed" | "skipped";

export interface StepConfig {
  prompt?: string;
  url?: string;
  method?: string;
  table?: string;
  message?: string;
  condition?: string;
  truePath?: string;
  falsePath?: string;
  approvalMessage?: string;
}

export interface WorkflowStep {
  id: string;
  workflowId: string;
  position: number;
  type: StepType;
  name: string;
  config: StepConfig;
}

export interface WorkflowTrigger {
  id: string;
  workflowId: string;
  type: TriggerType;
  enabled: boolean;
  config?: Record<string, string>;
}

export interface WorkflowRun {
  id: string;
  workflowId: string;
  orgId: string;
  status: RunStatus;
  startedAt: string;
  finishedAt?: string;
  trigger: TriggerType;
  currentStepId?: string;
}

export interface StepRun {
  id: string;
  runId: string;
  stepId: string;
  stepType: StepType;
  status: StepStatus;
  input?: unknown;
  output?: unknown;
  error?: string;
  attemptCount: number;
  approvedBy?: string;
  approvedAt?: string;
  updatedAt: string;
}

export interface Workflow {
  id: string;
  orgId: string;
  name: string;
  description: string;
  active: boolean;
  updatedAt: string;
  steps: WorkflowStep[];
  triggers: WorkflowTrigger[];
  runs: WorkflowRun[];
}

export interface WorkflowInput {
  id?: string;
  orgId: string;
  name: string;
  description: string;
  active: boolean;
  steps: WorkflowStep[];
  triggers: WorkflowTrigger[];
}

export interface DemoUser {
  id: string;
  name: string;
  email: string;
  orgId: string;
  role: Role;
}