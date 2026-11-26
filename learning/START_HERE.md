# Start Here – Learning TicketRace

This folder teaches the project from zero, using **our own code**. Read in this order:

| # | File | You will be able to explain… |
|---|---|---|
| 1 | this page | what TicketRace is and the 10 words you must know |
| 2 | [`BUSINESS_FLOW.md`](BUSINESS_FLOW.md) | what happens, step by step, when a buyer holds and releases a seat |
| 3 | [`ARCHITECTURE_GUIDE.md`](ARCHITECTURE_GUIDE.md) | every box in the architecture: why it exists, what it talks to, what happens when it fails |
| 4 | [`SOURCE_CODE_WALKTHROUGH.md`](SOURCE_CODE_WALKTHROUGH.md) | where each idea lives in the code, file by file |
| 5 | [`INSTRUCTOR_QUESTIONS.md`](INSTRUCTOR_QUESTIONS.md) | answers to the questions the instructor is likely to ask, with evidence |

## TicketRace in three sentences

TicketRace sells seats for popular campus events. When a sale opens, hundreds of buyers ask for the same seats within seconds; the system must **never sell a seat twice** and must keep working when a computer (a "node") or a program (a "service") crashes. It does this with a replicated database (CockroachDB), a message broker (RabbitMQ) and three small services that cooperate through messages.

## Ten words you must know

| Word | Everyday meaning | In TicketRace |
|---|---|---|
| **Node** | one computer in a group | one CockroachDB container (`crdb1`, `crdb2`, `crdb3`) |
| **Replica** | a copy | every piece of data is stored on 3 nodes (replication factor 3) |
| **Quorum / majority** | more than half must agree | a write counts only when 2 of the 3 copies have it – so one node can die without losing data |
| **Raft** | a voting protocol to agree on one order of changes | CockroachDB runs one Raft group per *range* (piece of a table) – there is no single global leader |
| **Transaction** | "all or nothing" | publishing an event writes the event, its sections and all seats – or none of them |
| **Serializable** | as if transactions ran one after another | two buyers grabbing the same seat at the same moment: exactly one wins |
| **Message / queue** | a letter waiting in a mailbox | order-service asks inventory-service to reserve a seat by putting a `ReserveSeat` message in a queue |
| **Outbox** | write the letter into your notebook before posting it | the message is saved in the database together with the change, so a crash can't lose it |
| **Idempotent** | doing it twice has the same effect as once | sending the same order twice (same `Idempotency-Key`) creates one order |
| **Saga** | a multi-step business process with "undo" steps | hold seat → (later: pay → confirm); on failure, compensating steps release the seat |

## How to run it yourself

```powershell
cd application
.\tasks.ps1 up        # starts everything (about 30 s)
.\tasks.ps1 status    # 3 live nodes, replication factor, queues
.\tasks.ps1 test      # 42 automated tests
```
Then open http://localhost:8080/events, the DB Console at http://127.0.0.1:8081 and the RabbitMQ UI at http://127.0.0.1:15672.
