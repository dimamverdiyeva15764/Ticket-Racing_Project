# 01 – Original Cassandra Version

**This version was never implemented.** The Phase 1 submission (`Phase+1_Group4 (1).pdf`, graded 70 %) was a design and requirements specification only; no Cassandra code, Docker files or tests were written, and the team's GitHub repository is empty.

Following our working rules, we do **not** reconstruct a Cassandra implementation and present it as the original submission.

What this folder will contain:

* a pointer to the Phase 1 report (kept outside the repository: `Desktop\Hub\Phase+1_Group4 (1).pdf`);
* a short summary of the Phase 1 design (Cassandra 5.0, RF = 3, LWT with Paxos for seats, `LOCAL_QUORUM` / `LOCAL_ONE` per operation, RabbitMQ commands, TTL holds) for the architecture-evolution comparison.

If a Cassandra comparison experiment is added later (e.g. LWT contention on one partition vs a CockroachDB serializable update), it will live in `phase-2/evidence/` and be labelled as a **new experiment**, not as the original version.
