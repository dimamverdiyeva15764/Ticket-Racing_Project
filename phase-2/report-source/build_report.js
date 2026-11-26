// Builds the Phase 2 report (Word) from the TicketRace Markdown sources.
//
//   node render_diagrams.js   (once, or after a diagram changes)
//   node build_report.js      -> ../TicketRace_Phase2_Report.docx
//
// Single source of truth: requirement status, acceptance criteria, failure scenarios and the
// ownership table are PARSED from the Markdown files, so the report cannot drift from them.
// Anything that needs real evidence is rendered as a yellow [TO BE COMPLETED] placeholder.
const fs = require('fs');
const path = require('path');
const {
  Document, Packer, Paragraph, TextRun, HeadingLevel, AlignmentType, Table, TableRow, TableCell,
  WidthType, ShadingType, ImageRun, PageBreak, Header, Footer, PageNumber, TableOfContents,
  LevelFormat, BorderStyle, PageOrientation, VerticalAlign,
} = require('docx');

const ROOT = path.resolve(__dirname, '..', '..');
const FIG = path.join(__dirname, 'figures');
const OUT = path.resolve(__dirname, '..', 'TicketRace_Phase2_Report.docx');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');

// ---------- report metadata (edit here) ----------
const REPORT_DATE = '25 November 2026';
const VERSION_NOTE = 'Phase 2 baseline v0.2 – 6/12 FR and 21/41 NFR verified';
// Milestone status: update as gates are passed (Not started | In progress | Finished)
const MILESTONE_STATUS = { M0: 'Finished', M1: 'Finished', M2: 'Finished', M3: 'Not started (backlog)', M4: 'Partly (DLQ only)', M5: 'Finished', M6: 'Finished' };

// ---------- page geometry (A4, DXA: 1440 = 1 inch) ----------
const A4 = { width: 11906, height: 16838 };
const MARGIN = 1134; // 2 cm
const FONT = 'Calibri';
const ACCENT = '1F3864';

// ---------- markdown helpers ----------
const clean = s => (s || '').replace(/\*\*/g, '').replace(/(^|[\s(])\*([^*\s][^*]*?)\*(?=[\s).,;:]|$)/g, '$1$2').replace(/`/g, '').replace(/\\\|/g, '|').replace(/\s+/g, ' ').trim();
const cells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split(' | ').map(c => c.trim());
function mdTableRows(md, firstColRegex) {
  return md.split('\n').filter(l => l.startsWith('|')).map(cells).filter(c => firstColRegex.test(clean(c[0])));
}
function section(md, startHeading, endRegex = /\n## /) {
  const i = md.indexOf(startHeading);
  if (i < 0) throw new Error(`Heading not found: ${startHeading}`);
  const rest = md.slice(i + startHeading.length);
  const j = rest.search(endRegex);
  return j < 0 ? rest : rest.slice(0, j);
}

// ---------- parse sources ----------
const frMd = read('docs/requirements/FUNCTIONAL_REQUIREMENTS.md');
const FR = frMd.split(/\n### /).slice(1).map(block => {
  const [head] = block.split('\n');
  const m = head.match(/^(FR-\d+)\s+–\s+(.+)$/);
  const grab = re => { const x = block.match(re); return x ? clean(x[1]) : ''; };
  return {
    id: m[1], title: clean(m[2]),
    requirement: grab(/\*\*Requirement:\*\*\s*([^\n]+)/),
    acceptance: grab(/\*\*Acceptance:\*\*\s*([^\n]+)/),
    component: grab(/\*\*Component:\*\*\s*(.+?)(?:\*\*Code|\*\*Test|\*\*Status|\n)/),
    code: grab(/\*\*Code:\*\*\s*([^\n]+)/),
    test: grab(/\*\*Test:\*\*\s*([^·\n]+)/),
    status: grab(/\*\*Status:\*\*\s*([^·\n]+)/),
    p2: grab(/\*\*Phase 2(?: scope)?:\*\*\s*([^\n]+)/),
  };
});

const nfrMd = read('docs/requirements/NONFUNCTIONAL_REQUIREMENTS.md');
const NFR_ID = /^(SAF|LIV|PERF|SCL|AVL|FT|SEC|MNT)-\d+$/;
const NFR = mdTableRows(section(nfrMd, '## 1. Requirements'), NFR_ID).map(c => ({
  id: clean(c[0]), name: clean(c[1]), acceptance: clean(c[2]), mc: clean(c[3]), component: clean(c[4]), p2: clean(c[5]), status: clean(c[6]),
}));
const REWORDED = mdTableRows(section(nfrMd, '## 2. Wording adapted'), /^[A-Z]+-\d/).map(c => c.map(clean));

const statusMd = read('docs/requirements/FEATURE_STATUS.md');
const FR_EVIDENCE = Object.fromEntries(mdTableRows(statusMd, /^FR-\d+$/).map(c => [clean(c[0]), { status: clean(c[3]), evidence: clean(c[4]) }]));

const NFR_EVID = Object.fromEntries(mdTableRows(read('phase-2/REQUIREMENT_STATUS.md'), /^[A-Z]+-\d+$/).map(c => [clean(c[0]), clean(c[2])]));
const SUMMARY = JSON.parse(read('phase-2/evidence/experiments/SUMMARY.json'));
const FAIL = mdTableRows(read('architecture/failure-scenarios/FAILURE_SCENARIOS.md'), /^F-\d+$/).map(c => c.map(clean));
const planMd = read('phase-2/PHASE_2_PLAN.md');
const MILESTONES = mdTableRows(planMd, /^M\d$/).map(c => c.map(clean));
const OWNERS = mdTableRows(section(planMd, '## 3. Who does what'), /^(Dilara|Ali|Habib|Vusat)/).map(c => c.map(clean));
const EXPERIMENTS = mdTableRows(section(planMd, '## 5. Experiments'), /^S\d$/).map(c => c.map(clean));

// consistency checks between sources
const warnings = [];
for (const r of FR) {
  const st = FR_EVIDENCE[r.id];
  if (!st) warnings.push(`${r.id} missing from FEATURE_STATUS.md`);
  else if (st.status !== r.status) warnings.push(`${r.id}: status '${r.status}' in FUNCTIONAL_REQUIREMENTS.md vs '${st.status}' in FEATURE_STATUS.md`);
}
if (FR.length !== 12) warnings.push(`expected 12 FRs, parsed ${FR.length}`);
if (NFR.length !== 41) warnings.push(`expected 41 NFRs, parsed ${NFR.length}`);

const frDone = FR.filter(r => r.status === 'Finished').length;
const nfrDone = NFR.filter(r => r.status === 'Finished').length;
const pct = (a, b) => `${(100 * a / b).toFixed(1).replace(/\.0$/, '')} %`;

// ---------- docx building blocks ----------
let figNo = 0, tabNo = 0;

function runs(text, base = {}) {
  // supports **bold** inside a string
  return String(text).split(/(\*\*[^*]+\*\*)/).filter(Boolean).map(part =>
    part.startsWith('**') ? new TextRun({ ...base, text: part.slice(2, -2), bold: true }) : new TextRun({ ...base, text: part }));
}
const P = (text, opts = {}) => new Paragraph({ children: runs(text, opts.run), spacing: { after: 120 }, alignment: opts.align, ...opts.para });
const H1 = text => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)], pageBreakBefore: true });
const H1keep = text => new Paragraph({ heading: HeadingLevel.HEADING_1, children: [new TextRun(text)] });
const H2 = text => new Paragraph({ heading: HeadingLevel.HEADING_2, children: [new TextRun(text)] });
const H3 = text => new Paragraph({ heading: HeadingLevel.HEADING_3, children: [new TextRun(text)] });
const bullet = (text, level = 0) => new Paragraph({ numbering: { reference: 'bullets', level }, children: runs(text), spacing: { after: 60 } });
const bullets = items => items.map(t => bullet(t));
const pageBreak = () => new Paragraph({ children: [new PageBreak()] });

function placeholder(text) {
  return new Paragraph({
    spacing: { before: 120, after: 160 },
    border: { left: { style: BorderStyle.SINGLE, size: 18, color: 'BF8F00', space: 6 } },
    children: [new TextRun({ text: '[TO BE COMPLETED] ', bold: true, highlight: 'yellow' }), new TextRun({ text, highlight: 'yellow' })],
  });
}

function caption(kind, text) {
  const n = kind === 'Figure' ? ++figNo : ++tabNo;
  return new Paragraph({
    alignment: kind === 'Figure' ? AlignmentType.CENTER : AlignmentType.LEFT,
    spacing: { before: kind === 'Figure' ? 60 : 200, after: kind === 'Figure' ? 240 : 80 },
    keepNext: kind === 'Table',
    children: [new TextRun({ text: `${kind} ${n}. `, bold: true, size: 18, color: ACCENT }), new TextRun({ text, italics: true, size: 18 })],
  });
}

function table(headers, rows, widths, opts = {}) {
  const total = widths.reduce((a, b) => a + b, 0);
  const fontSize = opts.size || 17;
  const shade = (i, text) => {
    if (opts.highlightCol !== i) return undefined;
    if (/Not started|In progress/.test(text)) return { fill: 'FBE5D6', type: ShadingType.CLEAR, color: 'auto' };
    if (/Finished/.test(text)) return { fill: 'E2EFDA', type: ShadingType.CLEAR, color: 'auto' };
    return undefined;
  };
  const mkCell = (text, i, header) => new TableCell({
    width: { size: widths[i], type: WidthType.DXA },
    verticalAlign: VerticalAlign.TOP,
    margins: { top: 50, bottom: 50, left: 90, right: 90 },
    shading: header ? { fill: 'D9E2F3', type: ShadingType.CLEAR, color: 'auto' } : shade(i, String(text)),
    children: String(text).split('\n').map(line => new Paragraph({ spacing: { after: 0 }, children: runs(line, { size: fontSize, bold: header || undefined }) })),
  });
  return new Table({
    width: { size: total, type: WidthType.DXA },
    columnWidths: widths,
    rows: [
      new TableRow({ tableHeader: true, cantSplit: true, children: headers.map((h, i) => mkCell(h, i, true)) }),
      ...rows.map(r => new TableRow({ cantSplit: true, children: r.map((c, i) => mkCell(c, i, false)) })),
    ],
  });
}
const spacer = () => new Paragraph({ spacing: { after: 120 }, children: [] });

function figure(file, text, { maxWidthIn = 6.6, maxHeightIn = 8.6 } = {}) {
  const buf = fs.readFileSync(path.join(FIG, file));
  const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
  const scale = Math.min((maxWidthIn * 96) / w, (maxHeightIn * 96) / h);
  return [
    new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120, after: 0 },
      children: [new ImageRun({ type: 'png', data: buf, transformation: { width: Math.round(w * scale), height: Math.round(h * scale) } })] }),
    caption('Figure', text),
  ];
}

// ---------- content ----------
const cover = [
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 600, after: 60 }, children: [new TextRun({ text: 'ADA University', size: 28, bold: true })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 60 }, children: [new TextRun({ text: 'School of Information Technologies and Engineering', size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 1400 }, children: [new TextRun({ text: 'INFT 6000: Principles of Distributed Systems – Fall 2026', size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'TicketRace', size: 64, bold: true, color: ACCENT })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'A Distributed Event Ticket Reservation System on CockroachDB', size: 30 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 900 }, children: [new TextRun({ text: 'Project Phase 2 – Summary Report', size: 28, bold: true })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 120 }, children: [new TextRun({ text: 'Group 4', size: 24, bold: true })] }),
  ...['Dilara Imamverdiyeva (15764)', 'Ali Pashayev (14102)', 'Habib Hasanov (11621)', 'Vusat Ahmadzada (14086)'].map(n =>
    new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 40 }, children: [new TextRun({ text: n, size: 22 })] })),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 400, after: 40 }, children: [new TextRun({ text: 'Instructor: Islam Elgedawy', size: 22 })] }),
  new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 600 }, children: [new TextRun({ text: REPORT_DATE, size: 22 })] }),
  new Paragraph({
    alignment: AlignmentType.CENTER, shading: { fill: 'FFF2CC', type: ShadingType.CLEAR, color: 'auto' },
    border: { top: { style: BorderStyle.SINGLE, size: 6, color: 'BF8F00', space: 4 }, bottom: { style: BorderStyle.SINGLE, size: 6, color: 'BF8F00', space: 4 } },
    children: [new TextRun({ text: `${VERSION_NOTE}. Requirement statuses reflect verified results only.`, bold: true, size: 20, color: '7F6000' })],
  }),
  pageBreak(),
  new Paragraph({ spacing: { after: 160 }, children: [new TextRun({ text: 'Contents', bold: true, size: 32, color: ACCENT })] }),
  new TableOfContents('Contents', { hyperlink: true, headingStyleRange: '1-2' }),
  P('If the contents list is empty, right-click it in Word and choose Update Field.', { run: { italics: true, size: 18, color: '7F7F7F' } }),
];

const ch1 = [
  H1('1. Project Overview and Phase 2 Objectives'),
  H2('1.1 Project overview'),
  P('TicketRace sells limited seats for high-demand campus events. When a sale opens, hundreds of buyers compete for the same seats within seconds. The system must guarantee that **a seat is never sold twice** and that **no buyer is charged without receiving a ticket**, even when a database node, a service instance, the message broker or the payment provider fails. TicketRace also offers a replicated, namespaced key-value (KV) service, as required by the syllabus definition of the project.'),
  P('Phase 1 specified the system on Apache Cassandra with 12 functional requirements (FR-01 … FR-12) and 41 non-functional requirements in eight groups (safety, liveness, performance, scalability, availability, fault tolerance, security, maintainability), each mapped to the ten minimum project criteria MC-1 … MC-10. Following the instructor\'s feedback on consistency and the recommendation to study the Saga pattern and realistic failure scenarios, Phase 2 moves the system to CockroachDB and redesigns the purchase workflow as an orchestrated Saga with reliable messaging.'),
  H2('1.2 Phase 2 objectives'),
  P('The Phase 2 instruction is to "submit a summary report as PDF about what is accomplished", with an expectation of at least 50 % of the functional and 50 % of the non-functional requirements. The two thresholds are calculated separately, and the requirement totals from Phase 1 are kept unchanged.'),
  caption('Table', 'Phase 2 thresholds and targets'),
  table(['Category', 'Total (Phase 1)', '50 % minimum', 'Phase 2 target'],
    [['Functional requirements', '12', '6', '10 (83 %)'], ['Non-functional requirements', '41', '21', '27 (66 %)']],
    [3200, 1900, 1900, 2638]),
  spacer(),
  P('A requirement is counted as **Finished** only when it is implemented, runs, and passes its acceptance test with saved evidence. Source code alone does not count.'),
];

const ch2 = [
  H1('2. Summary of Accomplishments'),
  P('This section lists the design work and the implementation work of the Phase 2 baseline (tag v0.2-phase2-baseline). Every Finished row is backed by files in the repository.'),
  caption('Table', 'Status of Phase 2 work areas'),
  table(['Work area', 'Status', 'Where'],
    [
      ['Analysis of Phase 1 and instructor requirements', 'Finished (design)', 'docs/design/INITIAL_ANALYSIS.md'],
      ['Technology and language selection (Python 3.12, FastAPI, CockroachDB, RabbitMQ)', 'Finished (design)', 'LANGUAGE_SELECTION.md, ARCHITECTURAL_DECISIONS.md'],
      ['Target architecture: C4 levels 1–3, final architecture, deployment, database view', 'Finished (design)', 'Chapter 4, architecture/'],
      ['Saga, outbox/inbox and idempotency design; state machines; 12 sequence diagrams', 'Finished (design)', 'Chapter 6, SAGA.md'],
      ['Requirement specification with testable acceptance criteria and traceability', 'Finished (design)', 'Chapters 7–8, docs/requirements/'],
      ['Failure analysis: 17 scenarios with solutions and planned tests', 'Finished (design)', 'Chapter 11, FAILURE_SCENARIOS.md'],
      ['Implementation: 3-node CockroachDB, RabbitMQ, NGINX, order/inventory/payment services, outbox, inbox, Saga hold path', 'Finished', 'application/ (tag v0.2-phase2-baseline)'],
      ['Automated tests: 45 unit, integration and end-to-end tests, all passing', 'Finished', 'phase-2/evidence/tests/'],
      ['Experiments: flash sale, load, contention, expiry, node kill, partition, two nodes down, replica kill, rolling restart, scale-out, add node, crash points', 'Finished', 'phase-2/evidence/experiments/'],
    ], [5200, 1700, 2738], { highlightCol: 1 }),
  spacer(),
  P('**Result:** 6 of 12 functional requirements (50 %) and 21 of 41 non-functional requirements (51.2 %) are verified on the running system; both Phase 2 thresholds are met. Requirements that were measured but missed their targets are reported as such (Chapter 8, phase-2/BACKLOG.md).'),
  ...figure('current-architecture.png', 'Current (implemented and verified) architecture – green: verified, grey: stub, white: backlog', { maxHeightIn: 6 }),
];

const W = [
  ['W1', 'Several consistency models to defend at once (LWT, QUORUM, ONE, last-write-wins)', 'One model: serializable transactions; stale reads only where explicitly chosen'],
  ['W2', 'Correctness depended on synchronised client clocks (TTL holds, LWW KV writes)', 'Hold expiry uses the database transaction timestamp; KV uses version numbers'],
  ['W3', 'Thin Saga: no persistent workflow state; a crash between steps relied on redelivery only', 'Persistent Saga orchestrator with states, timers, compensation and recovery'],
  ['W4', 'No answer to "database commit succeeded but the message was never sent"', 'Transactional Outbox, Inbox deduplication'],
  ['W5', 'Very large NFR surface, several unrealistic for a lab', 'All 41 kept unchanged; Phase 2 scope is the 27 that can be verified honestly'],
  ['W6', 'Bonus "containers" is not a real extension', 'Bonus B1 is now microservices transactional patterns (our own code)'],
  ['W7', 'Diagram elements not intended to be built', 'Diagrams mark target state separately from implemented state'],
];
const ch3 = [
  H1('3. Improvements since Phase 1'),
  H2('3.1 Weaknesses addressed'),
  P('The written Phase 1 feedback is not reproduced here; the list below is the team\'s own analysis of the Phase 1 design.'),
  caption('Table', 'Phase 1 weaknesses and how the new design answers them'),
  table(['#', 'Weakness in Phase 1', 'Answer in Phase 2'], W, [600, 4400, 4638]),
  H2('3.2 Migration from Cassandra to CockroachDB'),
  P('Cassandra is not limited to eventual consistency: with QUORUM reads and writes (R + W > N) a read sees the latest acknowledged write, and lightweight transactions provide a linearizable compare-and-set on one partition using Paxos [11]. What Cassandra does not provide is an atomic transaction over several rows and tables, and our Phase 1 design therefore had to combine several consistency levels. CockroachDB provides serializable ACID transactions over any rows, replicated by Raft per range, with one consistency model for the whole system [2].'),
  caption('Table', 'Cassandra (Phase 1 design) compared with CockroachDB (Phase 2)'),
  table(['Aspect', 'Cassandra 5.0 (Phase 1)', 'CockroachDB (Phase 2)'], [
    ['Data model', 'Wide-column, query-first tables', 'Relational SQL, constraints, foreign keys'],
    ['Replication', 'Leaderless, RF = 3, hinted handoff, read repair, anti-entropy', 'RF = 3, one Raft group per range, leaseholder per range'],
    ['Consistency', 'Tunable per query (ONE, QUORUM, ALL); LWT via Paxos per partition', 'Serializable transactions by default; non-stale reads'],
    ['Multi-row atomicity', 'Only within one partition (LWT) or logged batches', 'Any rows, any tables, in one transaction'],
    ['Failure behaviour', 'Available with weaker levels; LWT needs a quorum', 'Ranges without a majority become unavailable (CP)'],
    ['Partitioning', 'Consistent hashing (Murmur3, vnodes)', 'Range partitioning by primary key; explicit splits per section'],
  ], [2000, 3800, 3838]),
  spacer(),
  ...figure('ARCHITECTURE_EVOLUTION-1.png', 'Architecture evolution: Phase 1 design → CockroachDB version → final architecture', { maxHeightIn: 4.5 }),
];

const ch4 = [
  H1('4. Architecture (Target State)'),
  P('All diagrams in this chapter show the **target** architecture. What is implemented and verified today is shown in Figure 1 (current architecture, Chapter 2); the payment steps, KV service, retry queues, admission control and dashboards in these diagrams are backlog (phase-2/BACKLOG.md). Every arrow names its protocol and what it carries [14].'),
  H2('4.1 System context (C4 Level 1)'),
  P('TicketRace is used by buyers, event organizers, a test operator and an administrator. It depends on two external systems: the payment provider (represented in the lab by a mock service so that delays and failures can be injected) and an NTP time source that keeps clocks within CockroachDB\'s allowed offset.'),
  ...figure('system-context.png', 'System context diagram', { maxHeightIn: 5.2 }),
  H2('4.2 Containers (C4 Level 2)'),
  P('Three stateless Python services each own one database in a shared three-node CockroachDB cluster: **order-service** (users, orders, Saga orchestrator, KV service), **inventory-service** (events and seats – the only authority on seat ownership) and **payment-service** (the only component that talks to the payment provider). They exchange commands and replies through RabbitMQ. NGINX is the single entry point.'),
  ...figure('containers.png', 'Container diagram', { maxHeightIn: 6.5 }),
  caption('Table', 'Why three services'),
  table(['Service', 'Owns', 'Invariant it protects'], [
    ['order-service', 'users, orders, sagas, KV entries', 'every purchase reaches a defined end state'],
    ['inventory-service', 'events, sections, seats', 'a seat is sold at most once'],
    ['payment-service', 'payments', 'no lost or duplicated charge; external failures contained'],
  ], [2400, 3400, 3838]),
];

const ch4land = [
  H2('4.3 Finalized distributed architecture'),
  P('The main presentation diagram. Solid arrows are synchronous calls (HTTP, SQL); dashed arrows are asynchronous messages (AMQP) or metric pulls; thick arrows are Raft replication between CockroachDB nodes; the red box is failure injection used in experiments.'),
  ...figure('final-architecture.png', 'Finalized distributed system architecture (target state)', { maxWidthIn: 9.9, maxHeightIn: 4.9 }),
];

const ch4b = [
  H2('4.4 Service components (C4 Level 3)'),
  P('Inside order-service, the API checks the idempotency key and admission control before starting a Saga; the orchestrator changes Saga state only inside a transaction that also writes the next command into the outbox; a recovery loop resumes Sagas whose timers have passed. The component diagrams of inventory-service and payment-service are in Appendix A.'),
  ...figure('order-service.png', 'order-service components', { maxHeightIn: 6 }),
  H2('4.5 Deployment and cluster sizing'),
  P('The number of nodes is not the same as the replication factor. A range with replication factor n needs a majority of ⌊n/2⌋+1 replicas and therefore survives ⌊(n−1)/2⌋ failures; adding nodes while keeping RF = 3 spreads load but each range still survives only one failure.'),
  caption('Table', 'Deployment profiles'),
  table(['Item', 'Presentation profile (default)', 'Extended profile'], [
    ['CockroachDB', '3 nodes, RF = 3, quorum 2, tolerates 1 node', '5 nodes, RF = 5, quorum 3, tolerates 2 nodes'],
    ['RabbitMQ', '1 broker (stated single point of failure)', '3 brokers, quorum queues, tolerates 1 broker'],
    ['Services', 'order, inventory, payment ×2 each', 'scalable to ×3'],
    ['Memory estimate', '≈ 7 GB on the 14.9 GB host', '≈ 11 GB'],
  ], [2000, 3800, 3838]),
  spacer(),
  P('**Single-machine limitations:** all "nodes" share one host, so a host crash stops everything; partitions are simulated by disconnecting containers from the Docker network; latencies are lower than across real machines; the load generator shares CPU with the system. Results demonstrate mechanisms, not production performance.'),
  ...figure('deployment.png', 'Deployment view (presentation profile)', { maxHeightIn: 5.5 }),
  H2('4.6 Key architectural decisions'),
  caption('Table', 'Main architectural decisions (full list: ARCHITECTURAL_DECISIONS.md)'),
  table(['ID', 'Decision', 'Main reason'], [
    ['AD-01', 'CockroachDB is the only database of record', 'one consistency model; multi-row ACID transactions'],
    ['AD-02', 'Three services, one database each, in one cluster', 'genuine data ownership, so the Saga is real'],
    ['AD-03', 'Orchestrated Saga inside order-service', 'one place shows and recovers every purchase'],
    ['AD-04', 'Transactional Outbox and Inbox', 'no lost messages after commit; duplicates have no effect'],
    ['AD-06', 'Idempotency keys; order_id reused as hold token and payment key', 'safe retries at every boundary'],
    ['AD-08', 'One range per (event, section)', 'contention on one section does not block others'],
    ['AD-09', 'run_txn: retry 40001, map 40003 to "outcome unknown"; no external call inside', 'correct handling of serializable retries'],
    ['AD-10', 'Payment authorise / void behind a circuit breaker, outside transactions', 'no double charge; failures contained [13]'],
    ['AD-11', 'Admission control on the hold path', 'shed load before accepting work'],
    ['AD-18', 'Browsing without quorum depends on stale reads (to verify)', 'AVL-2 is reported "not met" if impossible'],
  ], [900, 4900, 3838]),
];

const ch5 = [
  H1('5. CockroachDB Design and Consistency Model'),
  H2('5.1 Ranges, Raft groups and leaseholders'),
  P('CockroachDB splits all data, sorted by primary key, into ranges. Each range is stored on three nodes (replication factor 3), and **the three replicas of one range form their own Raft group** – there is no single global leader. One replica holds the range lease (the leaseholder) and serves reads and coordinates writes. A write commits when a majority (2 of 3) of the replicas have appended it to their Raft log [1], [2].'),
  ...figure('DATABASE_ARCHITECTURE-1.png', 'Ranges, Raft groups and leaseholders (illustrative placement)', { maxHeightIn: 4.2 }),
  H2('5.2 Transactions and retries'),
  ...bullets([
    'Every transaction runs at **SERIALIZABLE** isolation. Concurrent conflicting transactions are ordered; one may be asked to restart with SQLSTATE **40001**, and our helper run_txn retries it up to five times with exponential backoff and jitter [3].',
    'If a commit\'s outcome is unknown because of a node or network failure, CockroachDB returns SQLSTATE **40003** ("result is ambiguous"). run_txn reports "outcome unknown", and the caller reads the rows by their idempotency key before deciding [4].',
    '**No external call is ever made inside a transaction.** A payment call inside a retried transaction could charge the buyer twice.',
    'Seats change state only through a conditional UPDATE (e.g. AVAILABLE → HELD only if still AVAILABLE or expired), so the database alone decides who wins a seat.',
  ]),
  H2('5.3 Failure behaviour'),
  caption('Table', 'Expected CockroachDB behaviour under failures (to be measured in experiment S2)'),
  table(['Event', 'Expected behaviour'], [
    ['1 of 3 nodes crashes', 'Ranges led by that node elect a new leader among the 2 survivors; short write pause; no data loss'],
    ['1 node partitioned', 'Majority side continues; isolated node cannot commit'],
    ['2 of 3 nodes down', 'No majority: requests time out after 2 s and services return HTTP 503; no partial writes'],
    ['Node returns', 'Catches up from the Raft log or a snapshot'],
  ], [2600, 7038]),
  H2('5.4 Consistency, CAP and PACELC'),
  ...bullets([
    '**Within one service:** serializable transactions; reads see every write committed before them.',
    '**Across services:** eventual consistency by design of the Saga; every intermediate state is defined and protected (Chapter 6).',
    '**CAP:** a range without a majority stops serving rather than return inconsistent data – the system is **CP** [5].',
    '**PACELC:** **PC/EC** – under a partition it chooses consistency; otherwise it still pays consensus latency on every write [6].',
  ]),
];

const ch6 = [
  H1('6. Saga, Reliable Messaging and Idempotency'),
  H2('6.1 Why a Saga is needed although CockroachDB is ACID'),
  P('A purchase changes data owned by three services and calls an external payment provider. A database transaction cannot include the payment call, and services may not write each other\'s databases. The purchase is therefore a **sequence of local ACID transactions** connected by messages; if a later step fails, earlier committed steps are reversed by **compensating transactions** – new business operations such as "release seat" or "void payment", not a database rollback [7].'),
  caption('Table', 'Options for the purchase transaction'),
  table(['Approach', 'Verdict for TicketRace'], [
    ['Single database transaction', 'Cannot include the external payment call; breaks data ownership'],
    ['Two-phase commit', 'Payment providers offer no prepare/commit; blocking if the coordinator fails'],
    ['Choreography Saga', 'Purchase state spread over three services; hard to observe and recover'],
    ['**Orchestration Saga (selected)**', 'One persistent state machine; one place for timeouts, retries and compensation'],
  ], [3000, 6638]),
  spacer(),
  P('A Saga does **not** provide global isolation: other transactions can see intermediate states. Invariants are protected by **semantic locks** – a seat that is HELD or PAYING cannot be taken by anyone else – and every Saga ends in a terminal state or in an explicitly tracked NEEDS_ATTENTION state [8].'),
  ...figure('STATE_MACHINES-4.png', 'Saga state machine', { maxHeightIn: 6.2 }),
  ...figure('SEQUENCES-1.png', 'Successful purchase: hold, then confirm with payment', { maxHeightIn: 8.4 }),
  ...figure('SEQUENCES-4.png', 'Payment declined: compensation releases the seat', { maxHeightIn: 5 }),
  H2('6.2 Transactional Outbox and Inbox'),
  ...bullets([
    '**Outbox:** a service writes the message it wants to send into its own outbox table in the **same transaction** as its business change. A relay publishes it with RabbitMQ publisher confirms [9], [12]. A crash after commit cannot lose the message.',
    '**Inbox:** a consumer inserts the message ID into its inbox table in the same transaction as the business change; a duplicate delivery hits the primary key and has no effect. The message is acknowledged only after commit.',
    'Delivery is **at-least-once**; combined with the inbox and idempotent operations, the business effect is **effectively once**. We do not claim exactly-once delivery. Messages that keep failing go to a dead-letter queue after five attempts [10].',
  ]),
  ...figure('SEQUENCES-7.png', 'Saga orchestrator crash: the surviving replica continues the purchase', { maxHeightIn: 4.6 }),
  H2('6.3 Idempotency at every boundary'),
  caption('Table', 'Idempotency mechanisms'),
  table(['Boundary', 'Key', 'Mechanism'], [
    ['Client → order-service', 'Idempotency-Key header', 'Primary key (user, key); stored response returned on retry; different body → 422'],
    ['Saga → participants', 'message_id = saga_id:step', 'Inbox primary key at the receiver'],
    ['Seat operations', 'hold token = order_id', 'Repeated hold finds the seat already held by this token'],
    ['Payment provider', 'payment key = order_id', 'Provider returns the first result for a key; void is final'],
    ['Compensations', 'same keys', 'Releasing or voiding twice has no second effect'],
  ], [2400, 2600, 4638]),
];

const frRows = FR.map(r => [
  r.id,
  `${r.requirement}\nAcceptance: ${r.acceptance}`,
  r.status,
  r.status === 'Finished' ? (FR_EVIDENCE[r.id]?.evidence || '') : `Not implemented. Planned component: ${r.component}${r.code ? ` (${r.code})` : ''}`,
  r.status === 'Finished' ? (FR_EVIDENCE[r.id]?.evidence || '') : `Planned test: ${r.test || '–'}`,
]);
const ch7 = [
  H1('7. Functional Requirements Progress'),
  P('Requirement wording is copied from Phase 1 (Table B-1); acceptance criteria were added to make each one testable. Phase 2 scope: FR-01–06 and FR-08–11; FR-07 is a stretch goal; FR-12 is planned for the final phase.'),
  caption('Table', 'Functional requirements – status and evidence'),
  table(['ID', 'Functional requirement and acceptance criteria', 'Status', 'Implementation evidence', 'Test evidence'], frRows, [800, 4300, 1100, 2000, 1438], { highlightCol: 2, size: 16 }),
];

const nfrRows = NFR.map(r => [r.id, r.name, r.acceptance, r.status, NFR_EVID[r.id] || '–']);
const ch8 = [
  H1keep('8. Non-Functional Requirements Progress'),
  P('Identifiers and intent are those of Phase 1 (Tables B-2 … B-9). Targets marked † had Cassandra-specific wording adapted to CockroachDB (table at the end of this chapter); no target was weakened.'),
  caption('Table', 'Non-functional requirements – status and verification evidence'),
  table(['ID', 'Non-functional requirement', 'Acceptance criteria', 'Status', 'Verification evidence'], nfrRows, [900, 2600, 8070, 1300, 1700], { highlightCol: 3, size: 16 }),
  H2('8.1 Wording adapted from Cassandra to CockroachDB'),
  caption('Table', 'Reworded requirement targets (†)'),
  table(['ID', 'Phase 1 wording', 'New wording', 'Reason', 'Weaker?'], REWORDED, [1300, 3700, 4170, 3900, 1500], { size: 16 }),
];

const ch9 = [
  H1('9. Completion Calculation'),
  P('Completion = verified Finished requirements ÷ total requirements × 100, calculated separately for each category.'),
  caption('Table', 'Verified completion'),
  table(['Category', 'Finished', 'Total', 'Completion', 'Required', 'Threshold met?'], [
    ['Functional', String(frDone), '12', pct(frDone, 12), '≥ 6 (50 %)', frDone >= 6 ? 'Yes' : 'No'],
    ['Non-functional', String(nfrDone), '41', pct(nfrDone, 41), '≥ 21 (50 %)', nfrDone >= 21 ? 'Yes' : 'No'],
  ], [2000, 1300, 1100, 1500, 1838, 1900]),
  spacer(),
  ...(frDone >= 6 && nfrDone >= 21 ? [] : [P('**Neither threshold is met yet** – no requirement has been implemented and verified. The milestone plan in Chapter 13 shows when each threshold is expected to be reached (FR at M2, NFR at M4). This report must not be submitted as final until both thresholds are met.', { run: { color: 'C00000' } })]),
];

const ch10 = [
  H1('10. Bonus Extensions'),
  P('Two extensions are targeted (5 % each). **Not yet claimed**: both are partly implemented and will be claimed only after live demonstration and instructor acceptance.'),
  caption('Table', 'Selected bonus extensions'),
  table(['Extension', 'What our team implements', 'Status'], [
    ['B1 – Microservices transactional management patterns', 'Orchestrated Saga with persistent state and recovery; compensations; Transactional Outbox; Inbox; idempotency keys', 'Implemented for the hold/release/expiry path (tests + crash experiments); payment steps backlog (FR-05)'],
    ['B2 – Metrics and controlled failure injection', 'Project-level Prometheus metrics; Grafana dashboards for failure demos; scripted, repeatable fault injection; experiments with stored results', 'Metrics, crash points and 12 scripted fault experiments implemented with stored results; Grafana dashboards backlog'],
  ], [2600, 5038, 2000]),
  spacer(),
  P('**Not claimed:** Raft leader election and sharding (performed by CockroachDB and RabbitMQ, which we only configure and observe) and container deployment (needed anyway to run the project). Phase 1 had proposed "containers" as a bonus; it is replaced by B1 because the instructor pointed us to the Saga pattern and because B1 is substantial code written by the team.'),
];

const ch11 = [
  H1('11. Distributed System Failures and Solutions'),
  P('Failure classes follow the course terminology: crash, omission, timing, network partition, database, application, business and partial failures. Byzantine failures are out of scope. Each scenario has a planned, repeatable test; scenarios that belong to finished requirements were executed (Chapter 12), the others depend on backlog features.'),
  caption('Table', 'Failure scenarios and planned solutions'),
  table(['ID', 'Scenario', 'Class', 'Solution', 'Component', 'Phase'], FAIL, [700, 2400, 1300, 2700, 1638, 900], { size: 15 }),
  spacer(),
  P('Observed outcomes of the executed scenarios are in Chapter 12 (experiment verdicts) and phase-2/evidence/experiments/.'),
];

const ch12 = [
  H1('12. Testing Method and Experiments'),
  H2('12.1 Test levels'),
  ...bullets([
    '**Unit tests** (pytest) for the seat engine, the Saga transition table, the circuit breaker and the messaging library.',
    '**Integration tests** against a real CockroachDB and RabbitMQ: concurrent holds (200 attempts, exactly one winner), duplicate deliveries, outbox recovery after a crash.',
    '**End-to-end tests** through NGINX: register, publish, browse, hold, confirm, release, expiry, KV, payment decline, DLQ replay.',
    '**Audit tool** run after every test: no seat sold twice, no SOLD seat without an authorised payment, no authorised payment older than 60 s without a sale or a void.',
  ]),
  H2('12.2 Experiments'),
  P('Procedure: clean start, 30 s warm-up, 120 s measurement, audit, three runs. A target counts as met only if all three runs meet it.'),
  caption('Table', 'Planned experiments'),
  table(['ID', 'Question', 'Owner', 'Requirements'], EXPERIMENTS, [700, 5400, 1200, 2338]),
  spacer(),
  P('**Environment:** one Windows 11 laptop (16 logical cores, 14.9 GB RAM, ~10.7 GB for Docker), Docker 29.9.2, CockroachDB v26.4.1, RabbitMQ 4.4.1, NGINX 1.30.8, Python 3.12.16. Every experiment ran on a freshly reset cluster. Fault experiments used 10 holds/s + 20 reads/s, a load this laptop sustains (at 30 + 50 req/s the cluster queued even without faults – kept in the evidence).'),
  caption('Table', 'Experiment verdicts (generated from the raw results by tools/experiments/summarize.py)'),
  table(['Requirement', 'Target', 'Runs: measured', 'Verdict'], SUMMARY.map(x => [x.requirement, x.target, Object.entries(x.runs).map(([k, v]) => `run ${k}: ${v.measured}`).join(' | '), x.status]), [1500, 2800, 4138, 1200], { size: 15 }),
];

const ch13 = [
  H1('13. Remaining Work and Limitations'),
  H2('13.1 Milestones'),
  caption('Table', 'Milestone plan and status'),
  table(['#', 'Milestone', 'Requirements it can finish', 'Cumulative FR / NFR', 'Status'],
    MILESTONES.map(m => [m[0], m[1], m[3], m[4], MILESTONE_STATUS[m[0]] || 'Not started']), [600, 2200, 3838, 1700, 1300], { highlightCol: 4 }),
  spacer(),
  P('The functional threshold is reached at M2, but the non-functional threshold only at M4; experiments in M5 provide the margin.'),
  H2('13.2 Known limitations'),
  ...bullets([
    'One RabbitMQ broker and one NGINX instance are single points of failure in the presentation profile; durable queues and the outbox prevent loss of accepted work.',
    'All containers run on one host; partitions are simulated with Docker networking.',
    'CockroachDB runs in insecure mode and NGINX without TLS inside the lab network (SEC-3, SEC-4 not met).',
    'Browsing with two of three database nodes down (AVL-2) depends on stale reads still working without a quorum; to be verified.',
    'The payment provider is a mock; real providers behave differently. Refunds of captured payments are out of scope (authorise / void only).',
    'CockroachDB licensing requirements for a multi-node cluster must be confirmed against the official documentation before M0.',
  ]),
];

const ch14 = [
  H1('14. Individual Contributions'),
  P('Work is divided into four areas of comparable size. Each student documents and presents the area they built.'),
  caption('Table', 'Areas of responsibility'),
  table(['Student', 'Area', 'Requirements owned', 'Experiment'], OWNERS, [1700, 3600, 2838, 1500], { size: 16 }),
  spacer(),
  P('**AI assistance:** the Phase 2 baseline was implemented with AI assistance (Claude); every commit records this (Co-Authored-By). The completed work is divided among the four members by architectural responsibility (team-distribution/TASK_DISTRIBUTION.md); each member reviews, runs, tests and presents their package and records their own contribution below.'),
  ...['Dilara Imamverdiyeva', 'Ali Pashayev', 'Habib Hasanov', 'Vusat Ahmadzada'].flatMap(n => [H3(n), placeholder('My review, my own tests and any changes I made (commits) – to be written by the team member.')]),
];

const refs = [
  '[1] D. Ongaro and J. Ousterhout, "In search of an understandable consensus algorithm," in Proc. USENIX ATC, 2014, pp. 305–319.',
  '[2] Cockroach Labs, "Architecture overview; Replication layer; Transaction layer," CockroachDB documentation. [Online]. Available: https://www.cockroachlabs.com/docs/stable/architecture/overview',
  '[3] Cockroach Labs, "Transaction retry error reference," CockroachDB documentation. [Online]. Available: https://www.cockroachlabs.com/docs/stable/transaction-retry-error-reference',
  '[4] Cockroach Labs, "Common errors and solutions – result is ambiguous," CockroachDB documentation. [Online]. Available: https://www.cockroachlabs.com/docs/stable/common-errors',
  '[5] S. Gilbert and N. Lynch, "Brewer\'s conjecture and the feasibility of consistent, available, partition-tolerant web services," ACM SIGACT News, vol. 33, no. 2, pp. 51–59, 2002.',
  '[6] D. Abadi, "Consistency tradeoffs in modern distributed database system design," IEEE Computer, vol. 45, no. 2, pp. 37–42, 2012.',
  '[7] H. Garcia-Molina and K. Salem, "Sagas," in Proc. ACM SIGMOD, 1987, pp. 249–259.',
  '[8] C. Richardson, Microservices Patterns. Manning, 2018.',
  '[9] RabbitMQ, "Consumer acknowledgements and publisher confirms." [Online]. Available: https://www.rabbitmq.com/docs/confirms',
  '[10] RabbitMQ, "Dead letter exchanges." [Online]. Available: https://www.rabbitmq.com/docs/dlx',
  '[11] A. Lakshman and P. Malik, "Cassandra: A decentralized structured storage system," ACM SIGOPS Operating Systems Review, vol. 44, no. 2, pp. 35–40, 2010.',
  '[12] G. Hohpe and B. Woolf, Enterprise Integration Patterns. Addison-Wesley, 2003.',
  '[13] M. T. Nygard, Release It! Design and Deploy Production-Ready Software, 2nd ed. Pragmatic Bookshelf, 2018.',
  '[14] S. Brown, "The C4 model for visualising software architecture." [Online]. Available: https://c4model.com',
];
const references = [H1('References'), ...refs.map(r => new Paragraph({ spacing: { after: 80 }, indent: { left: 440, hanging: 440 }, children: [new TextRun({ text: r, size: 20 })] }))];

const seqTitles = {
  2: 'Concurrent purchases of the same seat', 3: 'Duplicate purchase request', 5: 'Reservation expiry',
  6: 'Compensation after payment (confirmation fails permanently)', 8: 'Message broker failure', 9: 'Database node failure',
  10: 'Payment response timeout (late success)', 11: 'Compensation failure', 12: 'System recovery after quorum loss',
};
const appendix = [
  H1('Appendix A. Additional Diagrams'),
  ...figure('BUSINESS_PROCESS-1.png', 'Business process: ticket purchase lifecycle', { maxHeightIn: 8 }),
  ...figure('inventory-service.png', 'inventory-service components', { maxHeightIn: 5 }),
  ...figure('payment-service.png', 'payment-service components', { maxHeightIn: 5 }),
  ...figure('STATE_MACHINES-1.png', 'Seat state machine', { maxHeightIn: 4.5 }),
  ...figure('STATE_MACHINES-2.png', 'Order state machine', { maxHeightIn: 5 }),
  ...figure('STATE_MACHINES-3.png', 'Payment state machine', { maxHeightIn: 4.5 }),
  ...Object.entries(seqTitles).flatMap(([n, t]) => figure(`SEQUENCES-${n}.png`, `Sequence: ${t}`, { maxHeightIn: 6.5 })),
];

// ---------- document ----------
const mkHeader = () => new Header({ children: [new Paragraph({
  border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: 'A6A6A6', space: 2 } },
  children: [new TextRun({ text: 'INFT 6000 – TicketRace – Phase 2 Summary Report (Group 4)', size: 16, color: '7F7F7F' })],
}) ] });
const mkFooter = () => new Footer({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [
  new TextRun({ text: `${VERSION_NOTE}   |   Page `, size: 16, color: '7F7F7F' }),
  new TextRun({ children: [PageNumber.CURRENT], size: 16, color: '7F7F7F' }),
] }) ] });
const margin = { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN };
const portrait = { page: { size: { width: A4.width, height: A4.height }, margin } };
const landscape = { page: { size: { width: A4.width, height: A4.height, orientation: PageOrientation.LANDSCAPE }, margin } };
const body = (props, children) => ({ properties: props, headers: { default: mkHeader() }, footers: { default: mkFooter() }, children });

const doc = new Document({
  creator: 'Group 4', title: 'TicketRace – Phase 2 Summary Report', description: VERSION_NOTE,
  features: { updateFields: true },
  styles: {
    default: {
      document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { line: 276 } } },
      heading1: { run: { font: FONT, size: 32, bold: true, color: ACCENT }, paragraph: { spacing: { before: 240, after: 160 }, keepNext: true } },
      heading2: { run: { font: FONT, size: 26, bold: true, color: ACCENT }, paragraph: { spacing: { before: 240, after: 100 }, keepNext: true } },
      heading3: { run: { font: FONT, size: 23, bold: true, color: '404040' }, paragraph: { spacing: { before: 160, after: 60 }, keepNext: true } },
    },
  },
  numbering: { config: [{ reference: 'bullets', levels: [
    { level: 0, format: LevelFormat.BULLET, text: '•', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 400, hanging: 260 } } } },
    { level: 1, format: LevelFormat.BULLET, text: '–', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 800, hanging: 260 } } } },
  ] }] },
  sections: [
    { properties: portrait, children: cover },
    body(portrait, [...ch1, ...ch2, ...ch3, ...ch4]),
    body(landscape, ch4land),
    body(portrait, [...ch4b, ...ch5, ...ch6, ...ch7]),
    body(landscape, ch8),
    body(portrait, [...ch9, ...ch10, ...ch11, ...ch12, ...ch13, ...ch14, ...references, ...appendix]),
  ],
});

Packer.toBuffer(doc).then(buf => {
  fs.writeFileSync(OUT, buf);
  console.log(`wrote ${OUT} (${(buf.length / 1048576).toFixed(1)} MB)`);
  console.log(`parsed: ${FR.length} FR, ${NFR.length} NFR, ${REWORDED.length} reworded, ${FAIL.length} failure scenarios, ${MILESTONES.length} milestones, ${OWNERS.length} owners, ${EXPERIMENTS.length} experiments`);
  console.log(`completion: FR ${frDone}/12, NFR ${nfrDone}/41; figures ${figNo}, tables ${tabNo}`);
  if (warnings.length) { console.log('WARNINGS:'); warnings.forEach(w => console.log('  - ' + w)); }
});
