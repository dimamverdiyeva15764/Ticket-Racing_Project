# Architecture Evolution

| | Phase 1 (Cassandra) – **design only, never implemented** | CockroachDB version (not built – see note below) | Final architecture (`application/`) |
|---|---|---|---|
| Database | Cassandra 5.0, RF = 3, tunable consistency, LWT (Paxos) for seats | CockroachDB, RF = 3, serializable transactions, Raft per range | same as middle column |
| Services | API ×2, worker ×2 | one service | order, inventory, payment ×2 each |
| Purchase workflow | hold → pay → confirm inside one worker | one service: local transactions + direct payment call | orchestrated Saga with persistent state and compensations |
| Messaging | RabbitMQ, publish after DB write | none | RabbitMQ + Transactional Outbox + Inbox |
| Consistency story | several models (LWT, QUORUM, ONE, LWW) | one: serializable | serializable inside a service, eventual (by Saga) across services |
| Clock dependence | TTL holds and LWW writes depend on NTP | DB timestamp only | DB timestamp only |

```mermaid
flowchart LR
    subgraph P1["Phase 1 - Cassandra (design only)"]
        a1["API x2"] --> q1["RabbitMQ"] --> w1["Worker x2"] --> c1[("Cassandra<br/>LWT per seat")]
        a1 --> c1
    end
    subgraph V2["CockroachDB version"]
        a2["Single service"] --> d2[("CockroachDB<br/>serializable txns")]
        a2 --> p2["Payment mock<br/>(direct call)"]
    end
    subgraph V3["Final"]
        n3["NGINX"] --> o3["order-service<br/>Saga orchestrator"]
        n3 --> i3["inventory-service"]
        o3 -.->|"outbox / inbox"| m3["RabbitMQ"]
        m3 -.-> i3
        m3 -.-> p3["payment-service"]
        o3 --> d3[("CockroachDB")]
        i3 --> d3
        p3 --> d3
        p3 --> x3["Payment provider"]
    end
    P1 -->|"fixes: one consistency model,<br/>multi-row atomicity, no clock-based LWW"| V2
    V2 -->|"fixes: crash between DB commit and message,<br/>payment outside transactions, recovery after crashes,<br/>independent failure of components"| V3
```

## Problems each step addresses

1. **Cassandra → CockroachDB:** multi-row atomic transactions (seat + order data together), a single strong consistency model, no correctness dependence on client clocks, automatic failover by Raft without tuning consistency per query.
2. **Single service → final:** what the database alone cannot solve – the external payment call, crashes between a commit and a message, duplicate deliveries, and recovering half-finished purchases. These are solved by the Saga, the outbox and inbox, idempotency keys and persistent timers.

**Remaining unresolved in the middle version (to demonstrate why the final exists):** a crash after the payment call but before the database write leaves an authorised payment with no record; there is no retry or compensation workflow; no messaging means no load shedding on a queue.
