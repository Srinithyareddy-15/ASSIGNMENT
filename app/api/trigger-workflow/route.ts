import { NextRequest, NextResponse } from "next/server";

const GRAPHQL_URL = process.env.HASURA_GRAPHQL_URL;
const ADMIN_SECRET = process.env.HASURA_GRAPHQL_ADMIN_SECRET;
const GROQ_API_KEY = process.env.GROQ_API_KEY;

type Step = {
  id: string;
  step_order: number;
  name: string;
  type: string;
  config: Record<string, any>;
};
type RunContext = {
  previousOutput: any;
};

async function gql(
  query: string,
  variables: Record<string, any> = {}
) {
  if (!GRAPHQL_URL) {
    throw new Error("HASURA_GRAPHQL_URL is not configured");
  }

  if (!ADMIN_SECRET) {
    throw new Error("HASURA_GRAPHQL_ADMIN_SECRET is not configured");
  }

  const response = await fetch(GRAPHQL_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-hasura-admin-secret": ADMIN_SECRET,
    },
    body: JSON.stringify({
      query,
      variables,
    }),
  });

  const text = await response.text();

  let json: any;

  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(
      `Hasura returned non-JSON response (${response.status}): ${text.slice(
        0,
        500
      )}`
    );
  }

  if (!response.ok) {
    throw new Error(
      `Hasura HTTP ${response.status}: ${JSON.stringify(json)}`
    );
  }

  if (json.errors) {
  console.error(
    "HASURA ERROR:",
    JSON.stringify(json.errors, null, 2)
  );

  throw new Error(
    json.errors
      .map((e: any) => e.message)
      .join(", ")
  );
}

  return json.data;
}

async function updateStepRun(
  stepRunId: string,
  values: Record<string, any>
) {
  await gql(
    `
      mutation UpdateStepRun(
        $id: uuid!
        $values: step_runs_set_input!
      ) {
        update_step_runs_by_pk(
          pk_columns: { id: $id }
          _set: $values
        ) {
          id
          status
        }
      }
    `,
    {
      id: stepRunId,
      values,
    }
  );
}

async function createStepRun(
  runId: string,
  step: Step
) {
  const data = await gql(
    `
      mutation CreateStepRun(
        $runId: uuid!
        $stepId: uuid!
      ) {
        insert_step_runs_one(
          object: {
            workflow_run_id: $runId
            workflow_step_id: $stepId
            status: "pending"
            attempt_count: 0
          }
        ) {
          id
        }
      }
    `,
    {
      runId,
      stepId: step.id,
    }
  );

  return data.insert_step_runs_one.id;
}

async function retry<T>(
  fn: () => Promise<T>,
  attempts = 2
): Promise<T> {
  let lastError: any;

  for (let i = 1; i <= attempts; i++) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;

      if (i < attempts) {
        await new Promise((resolve) =>
          setTimeout(resolve, 1000)
        );
      }
    }
  }

  throw lastError;
}

async function callLLM(prompt: string) {
  if (!GROQ_API_KEY) {
    throw new Error("GROQ_API_KEY is not configured");
  }

  return retry(async () => {
    const response = await fetch(
      "https://api.groq.com/openai/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${GROQ_API_KEY}`,
        },
        body: JSON.stringify({
          model: "llama-3.1-8b-instant",
          messages: [
            {
              role: "system",
              content:
                "You are a workflow AI agent. Keep your answer short. End your answer with the exact word APPROVE.",
            },
            {
              role: "user",
              content: prompt,
            },
          ],
          temperature: 0.2,
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();

      throw new Error(
        `LLM request failed: ${response.status} ${errorText}`
      );
    }

    const json = await response.json();

    return (
      json.choices?.[0]?.message?.content ?? ""
    );
  });
}

async function callHttp() {
  return retry(async () => {
    const response = await fetch(
      "https://httpbin.org/get",
      {
        method: "GET",
        headers: {
          Accept: "application/json",
        },
      }
    );

    if (!response.ok) {
      throw new Error(
        `HTTP request failed: ${response.status}`
      );
    }

    return await response.json();
  });
}

export async function POST(
  request: NextRequest
) {
  let runId: string | null = null;

  try {
    const body = await request.json();

    const workflowId = body.workflow_id;

    if (!workflowId) {
      return NextResponse.json(
        {
          error: "workflow_id is required",
        },
        {
          status: 400,
        }
      );
    }

    /*
     * Get authenticated user.
     *
     * For local testing we also allow body.user_id.
     */
    const userId =
      request.headers.get("x-hasura-user-id") ||
      body.user_id;

    if (!userId) {
      return NextResponse.json(
        {
          error: "Authentication required",
        },
        {
          status: 401,
        }
      );
    }

    /*
     * 1. Get workflow
     */
    const workflowData = await gql(
      `
        query GetWorkflow($id: uuid!) {
          workflows_by_pk(id: $id) {
            id
            name
            org_id

            organization {
              id
              name
              calls_used
              calls_allowed
            }

            workflow_steps(
              order_by: {
                step_order: asc
              }
            ) {
              id
              step_order
              name
              type
              config
            }
          }
        }
      `,
      {
        id: workflowId,
      }
    );

    const workflow =
      workflowData.workflows_by_pk;

    if (!workflow) {
      return NextResponse.json(
        {
          error: "Workflow not found",
        },
        {
          status: 404,
        }
      );
    }

    /*
     * 2. Check organization membership
     */
    const memberData = await gql(
      `
        query GetMembership(
          $orgId: uuid!
          $userId: uuid!
        ) {
          org_members(
            where: {
              org_id: { _eq: $orgId }
              user_id: { _eq: $userId }
            }
            limit: 1
          ) {
            id
            role
          }
        }
      `,
      {
        orgId: workflow.org_id,
        userId,
      }
    );

    const member =
      memberData.org_members?.[0];

    if (
      !member ||
      !["owner", "editor"].includes(member.role)
    ) {
      return NextResponse.json(
        {
          error:
            "You cannot trigger this workflow",
        },
        {
          status: 403,
        }
      );
    }

    /*
     * 3. Check quota
     */
    const organization =
      workflow.organization;

    if (!organization) {
      return NextResponse.json(
        {
          error:
            "Workflow organization not found",
        },
        {
          status: 500,
        }
      );
    }

    if (
      organization.calls_used >=
      organization.calls_allowed
    ) {
      return NextResponse.json(
        {
          error:
            "Organization quota exhausted",
        },
        {
          status: 429,
        }
      );
    }

    /*
     * 4. Create workflow run
     */
    const runData = await gql(
      `
        mutation CreateRun(
          $workflowId: uuid!
          $userId: uuid!
          $startedAt: timestamptz!
        ) {
          insert_workflow_runs_one(
            object: {
              workflow_id: $workflowId
              triggered_by: $userId
              trigger_type: "manual"
              status: "running"
              started_at: $startedAt
            }
          ) {
            id
          }
        }
      `,
      {
        workflowId,
        userId,
        startedAt:
          new Date().toISOString(),
      }
    );

    runId =
      runData.insert_workflow_runs_one.id;

    const context: RunContext = {
      previousOutput: null,
    };

    /*
     * Used by conditional_branch.
     * When false, the next step is skipped.
     */
    let skipNextStep = false;

    /*
     * 5. Execute workflow steps
     */
    for (
      const step of workflow.workflow_steps as Step[]
    ) {
      /*
       * Skip step after failed conditional
       */
      if (skipNextStep) {
        skipNextStep = false;

        const skippedStepRunId =
          await createStepRun(
            runId!,
            step
          );

        await updateStepRun(
          skippedStepRunId,
          {
            status: "skipped",
            completed_at:
              new Date().toISOString(),
          }
        );

        continue;
      }

      const stepRunId =
        await createStepRun(
          runId!,
          step
        );

      await updateStepRun(
        stepRunId,
        {
          status: "running",
          started_at:
            new Date().toISOString(),
          attempt_count: 1,
        }
      );

      try {
        let output: any = null;

        /*
         * LLM
         */
        if (step.type === "llm_call") {
          const prompt =
            step.config?.prompt ||
            "Analyze this workflow request and determine whether it should be approved.";

          output =
            await callLLM(prompt);
        }

        /*
         * HTTP
         */
        else if (
          step.type === "http_request"
        ) {
          output =
            await callHttp();
        }

        /*
         * CONDITIONAL
         */
        else if (
          step.type ===
          "conditional_branch"
        ) {
          const text =
            JSON.stringify(
              context.previousOutput ||
                ""
            );

          const condition =
            step.config?.contains ||
            "APPROVE";

          const passed = text
            .toUpperCase()
            .includes(
              String(
                condition
              ).toUpperCase()
            );

          output = {
            condition,
            passed,
            branch: passed
              ? "true"
              : "false",
          };

          /*
           * If false, skip the next step.
           */
          if (!passed) {
            skipNextStep = true;
          }
        }

        /*
         * APPROVAL GATE
         */
        else if (
          step.type ===
          "approval_gate"
        ) {
          await updateStepRun(
            stepRunId,
            {
              status: "paused",
              input:
                context.previousOutput,
            }
          );

          await gql(
            `
              mutation PauseRun(
                $id: uuid!
              ) {
                update_workflow_runs_by_pk(
                  pk_columns: {
                    id: $id
                  }
                  _set: {
                    status: "paused"
                  }
                ) {
                  id
                  status
                }
              }
            `,
            {
              id: runId!,
            }
          );

          return NextResponse.json({
            run_id: runId,
            status: "paused",
            message:
              "Workflow paused awaiting approval",
            step_run_id:
              stepRunId,
          });
        }

        /*
         * DB WRITE
         */
        else if (
          step.type === "db_write"
        ) {
          const key =
            step.config?.key ||
            "workflow_result";

          await gql(
            `
              mutation WriteData(
                $orgId: uuid!
                $runId: uuid!
                $key: String!
                $value: jsonb!
              ) {
                insert_workflow_data_one(
                  object: {
                    org_id: $orgId
                    workflow_run_id: $runId
                    key: $key
                    value: $value
                  }
                ) {
                  id
                }
              }
            `,
            {
              orgId:
                workflow.org_id,
              runId,
              key,
              value:
                context.previousOutput,
            }
          );

          output = {
            saved: true,
            key,
          };
        }

        /*
         * NOTIFY
         */
        else if (
          step.type === "notify"
        ) {
          output = {
            notified: true,
            message:
              step.config?.message ||
              "Workflow notification",
          };
        }

        /*
         * Unsupported step
         */
        else {
          throw new Error(
            `Unsupported step type: ${step.type}`
          );
        }

        /*
         * Save output for next step
         */
        context.previousOutput =
          output;

        await updateStepRun(
          stepRunId,
          {
            status: "completed",
            output,
            completed_at:
              new Date().toISOString(),
          }
        );
      } catch (error: any) {
        /*
         * Mark step failed
         */
        await updateStepRun(
          stepRunId,
          {
            status: "failed",
            error:
              error?.message ||
              "Step failed",
            completed_at:
              new Date().toISOString(),
          }
        );

        /*
         * Mark workflow failed
         */
        await gql(
          `
            mutation FailRun(
              $id: uuid!
              $error: String!
              $completedAt: timestamptz!
            ) {
              update_workflow_runs_by_pk(
                pk_columns: {
                  id: $id
                }
                _set: {
                  status: "failed"
                  error: $error
                  completed_at: $completedAt
                }
              ) {
                id
                status
              }
            }
          `,
          {
            id: runId!,
            error:
              error?.message ||
              "Workflow failed",
            completedAt:
              new Date().toISOString(),
          }
        );

        return NextResponse.json(
          {
            run_id: runId,
            status: "failed",
            error:
              error?.message ||
              "Workflow failed",
          },
          {
            status: 500,
          }
        );
      }
    }

    /*
     * 6. Complete workflow
     */
    await gql(
      `
        mutation CompleteRun(
          $id: uuid!
          $completedAt: timestamptz!
        ) {
          update_workflow_runs_by_pk(
            pk_columns: {
              id: $id
            }
            _set: {
              status: "completed"
              completed_at: $completedAt
            }
          ) {
            id
            status
          }
        }
      `,
      {
        id: runId!,
        completedAt:
          new Date().toISOString(),
      }
    );

    /*
     * 7. Increment quota
     */
    await gql(
      `
        mutation IncrementQuota(
          $orgId: uuid!
          $current: Int!
        ) {
          update_organizations_by_pk(
            pk_columns: {
              id: $orgId
            }
            _set: {
              calls_used: $current
            }
          ) {
            id
            calls_used
          }
        }
      `,
      {
        orgId:
          workflow.org_id,
        current:
          organization.calls_used + 1,
      }
    );

    /*
     * 8. Success response
     */
    return NextResponse.json({
      run_id: runId,
      status: "completed",
      message:
        "Workflow completed successfully",
    });
  } catch (error: any) {
    console.error(
      "TRIGGER WORKFLOW ERROR:",
      error
    );

    return NextResponse.json(
      {
        run_id: runId,
        error:
          error?.message ||
          "Internal server error",
      },
      {
        status: 500,
      }
    );
  }
}