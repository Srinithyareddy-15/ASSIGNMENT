# Architecture

```text
Next.js UI
   |
   +-- fake REST API now
   |      |
   |      +-- fake DB
   |      +-- fake runner
   |      +-- SSE live stream
   |
   +-- production replacement
          |
          +-- Nhost Auth
          +-- Hasura GraphQL
          +-- PostgreSQL
          +-- Hasura Actions
          +-- Event Trigger / Scheduled Function
          +-- GraphQL Subscription
```

The key frontend contract is intentionally independent of transport. Replace `/api/workflows`, `/api/runs`, `/api/approve` and the SSE EventSource with GraphQL queries/mutations/subscriptions while keeping the workflow builder UI intact.
