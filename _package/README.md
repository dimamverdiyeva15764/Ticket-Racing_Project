# Habib Hasanov – reliable messaging, deployment and integration

**You own:** the Transactional Outbox, the Inbox, the message consumer, the RabbitMQ topology, configuration, Docker Compose, the test infrastructure, the integration of all packages and the report. Full list: `MY_FILES.txt`.

## Beginner explanation
Services talk by letters (messages). Writing the letter into the same database transaction as the change (outbox) means a crash cannot lose it; recording the number of each received letter (inbox) means a letter delivered twice has no second effect. The broker may deliver a letter more than once; we make that harmless instead of pretending it cannot happen.

## Your files explained
| File | What it does |
|---|---|
| `application/libs/trcommon/outbox.py` | `enqueue()` inside the business transaction; `OutboxRelay`: claim → publish with publisher confirm → mark published; woken right after commit, 500 ms safety poll. |
| `application/libs/trcommon/inbox.py`, `consumer.py` | inbox insert + handler + replies in ONE transaction; ACK only after commit; database problem → requeue; poison message → DLQ. |
| `application/libs/trcommon/amqp.py`, `topology.py` | confirmed publishing; exchanges and quorum queues (delivery limit 5, dead-letter queues), `tr.notify`. |
| `application/libs/trcommon/config.py`, `runtime.py`, `log.py` | settings from `.env` (MNT-2), start-up order and `/health`, JSON logs with request IDs. |
| `application/docker-compose.yml`, `Dockerfile`, `tasks.ps1`, `.env.example`, `requirements.txt` | the whole deployment; secrets only in the git-ignored `.env`. |
| `application/contracts/MESSAGES.md`, `CONFIG.md`, `messages.schema.json` | messaging and configuration contracts. |
| `application/tests/conftest.py`, `tests/integration/test_messaging.py` | shared fixtures; outbox, broker outage, inbox, redelivery and DLQ tests. |

## Requirements and evidence you present
FR-09 · FT-6, AVL-3 (NGINX 6.8 s, broker 6.6 s), MNT-1 (clean start 32 s), MNT-2, MNT-5 (coverage: consumer 92 %, outbox 92 %). Evidence: `phase-2/evidence/tests/`, `phase-2/evidence/experiments/{crash-publish,crash-ack,restart-times,clean-start}/`.

## Likely instructor questions
* *Exactly-once?* No: at-least-once delivery plus the inbox gives an effectively-once effect.
* *Broker down?* Services still commit; rows wait in the outbox; the relay publishes them when the broker returns.
* *Why quorum queues with one broker?* The same configuration scales to a 3-broker cluster without code changes.

## Run and test your components

```powershell
cd application
.\tasks.ps1 up
.\tasks.ps1 test
docker compose --profile tools run --rm tests pytest -q tests/integration/test_messaging.py
```

## Git

```bash
git switch -c phase2/habib-review v0.2-phase2-baseline
# edit ONLY files listed in MY_FILES.txt, then
git commit -m "review(messaging): <what you checked or changed> (<requirement IDs>)"
git push -u origin phase2/habib-review     # pull request into main, reviewer: Dilara
```

## My contribution (fill in truthfully)

The code in this package was implemented with AI assistance (Claude) as part of the Phase 2 baseline.
* What I reviewed and now understand: …
* What I ran and tested myself (commands, results): …
* What I changed or improved (commits): …
