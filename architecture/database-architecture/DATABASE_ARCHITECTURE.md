# Database Architecture – CockroachDB (TARGET STATE)

> Statements about CockroachDB internals follow the official architecture documentation (cockroachlabs.com/docs, "Architecture overview", "Replication layer", "Transaction layer"). Version-specific details (exact defaults) will be checked against the installed version in Step 2.

## 1. Key ideas in plain language

* **Node** – one running `cockroach` process (one container: crdb1, crdb2, crdb3). Every node can accept SQL; the node a client is connected to is that client's **SQL gateway**.
* **Range** – CockroachDB cuts all data (sorted by primary key) into contiguous pieces called ranges. Our seat data is split so that each (event, section) is its own range.
* **Replica** – each range is stored on **3 nodes** (replication factor 3). These three copies are *voting replicas*. (Non-voting replicas exist for multi-region reads; we do not use them.)
* **Raft group** – the three replicas of **one range** form one Raft group. **There is no single global leader**: each range elects its own Raft leader. With 100 ranges there are 100 independent Raft groups, with leaders spread over the nodes.
* **Leaseholder** – one replica of each range holds the *range lease*; it serves reads and coordinates writes for that range. CockroachDB tries to keep the leaseholder and the Raft leader on the same replica.
* **Quorum** – a write is committed when a **majority (2 of 3)** of the range's replicas have it in their Raft log. Lose one replica → still a majority; lose two → the range cannot commit or serve consistent reads.

## 2. Picture

```mermaid
flowchart TB
    subgraph C["CockroachDB cluster - 3 nodes, RF = 3"]
        subgraph N1["crdb1"]
            r1a["R1 seats A<br/>LEADER + LEASEHOLDER"]
            r2a["R2 seats B<br/>follower"]
            r3a["R3 orders<br/>follower"]
        end
        subgraph N2["crdb2"]
            r1b["R1 seats A<br/>follower"]
            r2b["R2 seats B<br/>LEADER + LEASEHOLDER"]
            r3b["R3 orders<br/>follower"]
        end
        subgraph N3["crdb3"]
            r1c["R1 seats A<br/>follower"]
            r2c["R2 seats B<br/>follower"]
            r3c["R3 orders<br/>LEADER + LEASEHOLDER"]
        end
    end
    r1a ==>|"Raft group R1"| r1b
    r1a ==> r1c
    r2b ==>|"Raft group R2"| r2a
    r2b ==> r2c
    r3c ==>|"Raft group R3"| r3a
    r3c ==> r3b
```

*(Illustrative placement – the real placement is shown by `SHOW RANGES` in the evidence.)*

## 3. How a seat hold executes

1. inventory-service sends `UPDATE seats … WHERE … RETURNING …` to the node it is connected to (the **gateway**, say crdb1).
2. The gateway finds the range holding that seat (R1, section A) and sends the request to R1's **leaseholder**.
3. The leaseholder evaluates the condition at the transaction's timestamp (MVCC: every value is stored with a timestamp, so readers see a consistent snapshot without blocking writers) and proposes the write to R1's **Raft group**.
4. When **2 of 3** replicas have appended the entry to their Raft log, it is committed and applied.
5. Commit returns to the gateway, then to the service. The transaction record and write intents are resolved (CockroachDB's transaction protocol; for a single-range transaction this is a fast path).
6. If another transaction touched the same row concurrently, one of them is pushed or must restart (**SQLSTATE 40001**); our `run_txn` retries it.

A transaction that touches several ranges (e.g. publishing an event writes `events`, `sections` and many `seats` rows) is still atomic: CockroachDB uses a transaction record and write intents across ranges, committed with one atomic switch of the record.

## 4. Logical databases

| Database | Owner service | Tables |
|---|---|---|
| `orders_db` | order-service | users, idempotency_keys, orders, sagas, saga_log, outbox, inbox, kv_namespaces, kv_entries, dlq_replays, schema_migrations |
| `inventory_db` | inventory-service | events, sections, seats, outbox, inbox, schema_migrations |
| `payments_db` | payment-service | payments, outbox, inbox, schema_migrations |

All three are in the same cluster and therefore share replication and fault tolerance. The separation is ownership: each service's connection string names only its own database.

## 5. Failure behaviour

| Event | Ranges affected | What happens |
|---|---|---|
| 1 node crashes | ranges whose leader/leaseholder was on it | survivors elect a new leader (needs 2 of 3 votes) and take the lease; short write pause; no data loss (committed entries exist on ≥ 2 replicas) |
| 1 node partitioned | same | majority side continues; the isolated node cannot commit (no majority) and its lease expires |
| 2 nodes down | every range | no majority → writes and consistent reads block until timeout (2 s) → services return 503 |
| node returns | its replicas | catches up from the Raft log, or receives a snapshot if too far behind |
| node down for long | under-replicated ranges | with only 3 nodes there is nowhere to re-replicate; with 5 nodes and RF = 3, CockroachDB re-replicates to another node after the dead-node timeout |

## 6. Consistency guarantees we rely on

* **Serializable isolation** for every transaction (CockroachDB's default).
* **Non-stale reads** through the leaseholder.
* **Clock bound**: CockroachDB uses hybrid logical clocks and requires node clocks to stay within a configured maximum offset; all containers share the host clock (NTP-synchronised), so this holds in the lab.
* **Not** strict serializability for all pairs of unrelated transactions (documented CockroachDB behaviour) – irrelevant for our invariants, which are all on single rows or within one transaction.
