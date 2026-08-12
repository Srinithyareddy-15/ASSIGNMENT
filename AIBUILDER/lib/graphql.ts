/**
 * Backend swap point.
 *
 * The fake REST APIs used by this timed-assignment frontend intentionally mirror
 * the GraphQL contract you will implement in Hasura/Nhost later.
 *
 * Suggested production operations:
 *
 * query Workflows($orgId: uuid!) { workflows(where:{org_id:{_eq:$orgId}}) {...} }
 * mutation SaveWorkflow(...) { ... }
 * mutation TriggerWorkflowRun($workflowId: uuid!) { ... }
 * mutation ApproveStep($runId: uuid!, $stepId: uuid!) { ... }
 * subscription StepRuns($runId: uuid!) { step_runs(where:{run_id:{_eq:$runId}}) {...} }
 */

export const GRAPHQL_CONTRACT = {
  queries: ["workflowsByOrg", "workflowWithLatestRun"],
  mutations: ["saveWorkflow", "triggerWorkflowRun", "approveStep"],
  subscriptions: ["stepRunsByRunId"]
};