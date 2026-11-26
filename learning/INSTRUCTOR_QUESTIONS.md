# Instructor Questions – Answers With Evidence

Evidence paths are relative to `phase-2/evidence/`. Experiment verdicts: `experiments/SUMMARY.md`.

**1. Why did you move from Cassandra to CockroachDB?**
*Simple:* we need "all or nothing" changes over several rows and one clear consistency model. *Detail:* Cassandra gives tunable consistency and LWT (Paxos) on one partition, but no multi-row ACID transaction; our Phase 1 design mixed LWT, QUORUM, ONE and last-write-wins. CockroachDB gives serializable transactions over any rows, replicated by Raft per range. *Follow-up:* "Is Cassandra only eventually consistent?" – No: QUORUM reads + writes (R + W > N) are read-your-writes, LWT is linearizable per partition.

**2. How do you prevent overselling?**
One conditional `UPDATE … WHERE status='AVAILABLE' OR expired … RETURNING` per seat, inside a serializable transaction (`inventory_service/seats.py::reserve`). *Evidence:* 200 concurrent transactions on one seat → 1 winner (`tests/pytest_output.txt`); 50 buyers through the whole system → 1 HELD; 5 flash sales of 1,000 buyers → 0 double sales (`experiments/flash/`).

**3. Why do you need a Saga if CockroachDB has ACID?**
ACID covers one database transaction. A purchase spans three services that each own their data, and – in the payment step – an external provider that cannot join a database transaction. So the purchase is a sequence of local transactions with compensating steps (`docs/design/SAGA.md`). A compensation (release seat, void payment) is a new business operation, not a rollback, and a Saga gives no global isolation – HELD seats act as semantic locks.

**4. What happens if the orchestrator crashes in the middle?**
Saga state and timers are rows in `sagas`; the other replica's recovery loop (`saga.py::recovery_loop`) resends the pending command or compensates. Unacknowledged replies are redelivered to the surviving replica. *Evidence:* replica-kill experiment – 99.8 % success while killing replicas (`experiments/replica-kill/`).

**5. What if a service commits but crashes before sending its message?**
The message is in the outbox table, committed with the change; another relay publishes it. *Evidence:* crash-publish experiment – the replica exited at the crash point (exit 137), 0 errors, audit clean (`experiments/crash-publish/`).

**6. How do you handle duplicate messages?**
At-least-once delivery + Inbox: the message ID is inserted in the same transaction as the effect; a duplicate hits the primary key and is skipped. *Evidence:* integration test (same message twice → counter 1) and crash-ack experiment. We do **not** claim exactly-once delivery – only an effectively-once effect.

**7. Where does Raft leader election happen?**
Inside CockroachDB, per range: every range's three replicas form a Raft group with its own leader and a leaseholder. There is no global leader. After killing `crdb2`, ranges it led elected new leaders on the survivors; holds were back to normal immediately and all ranges were fully replicated after it rejoined (`experiments/node-kill/`, runs 4–6).

**8. What is your quorum and what can you tolerate?**
Replication factor 3 → majority 2 → one node may fail. With two down, ranges have no majority: requests fail fast (2 s statement timeout → HTTP 503) and nothing is written partially (`experiments/two-down/`). More nodes with RF 3 spread load but do not tolerate more failures per range; RF 5 would tolerate 2.

**9. CAP and PACELC?**
CP – a minority partition stops serving instead of answering wrongly (partition experiment: the majority side kept 99.3 % success). PACELC: PC/EC.

**10. What is idempotent in your API?**
`POST /orders` with `Idempotency-Key`: same key → same order (10 simultaneous copies → 1 order); same key, different body → 422; release twice → same answer. Inside the system the hold token is the order ID, so re-sent commands do not hold a second seat.

**11. Single points of failure?**
NGINX and the single RabbitMQ broker (stated lab limitations; both restart in under 7 s – `experiments/restart-times/`). Everything else runs in two or three copies.

**12. Which parts did your team implement – and with what help?**
The baseline was implemented with AI assistance (Claude) and is recorded as such in the commit history; each team member reviewed, ran and tested the components in their package (`team-distribution/`). Built-in features (Raft, replication, quorum queues) are configured and verified by us, not claimed as our own implementation.

**13. Which requirements are not met yet?**
See `phase-2/REQUIREMENT_STATUS.md`. Example: LIV-2 (every answer within 5 s) – under a 1,000-buyer burst the slowest answers took up to 26 s on our single laptop.
