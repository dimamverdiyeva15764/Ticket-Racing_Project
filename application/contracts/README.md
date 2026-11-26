# Shared Contracts (frozen at the Phase 2 baseline)

These files define how the parts of TicketRace talk to each other. They cover the **whole** target system, including parts that are still in the backlog, so that future work does not need to change them.

| File | Defines |
|---|---|
| [`openapi.yaml`](openapi.yaml) | Every HTTP endpoint behind NGINX: path, role, request, responses. `x-status: implemented` or `x-status: backlog`. |
| [`MESSAGES.md`](MESSAGES.md) | RabbitMQ topology (exchanges, queues, routing keys) and every command, reply and event with its JSON body. |
| [`messages.schema.json`](messages.schema.json) | JSON Schema of the message bodies (used by tests). |
| [`ERRORS.md`](ERRORS.md) | Error body format and every error code with its HTTP status. |
| [`CONFIG.md`](CONFIG.md) | Every environment variable, its default and who reads it. |
| `../database/migrations/` | The database schema of `orders_db`, `inventory_db`, `payments_db` (all tables, including backlog ones). |

## Change rule

1. A contract change needs a pull request approved by **two** team members, one of whom owns a component affected by the change.
2. Never edit an existing migration file. Schema changes are new numbered files (`002_….sql`) in the owning database folder.
3. New message types or fields are **additive only**: consumers must ignore unknown fields.
