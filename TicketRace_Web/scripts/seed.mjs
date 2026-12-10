// Seeds demo data through the REAL TicketRace API (no direct database writes).
//   node scripts/seed.mjs            (gateway defaults to http://localhost:8080)
//   TICKETRACE_GATEWAY=http://host:8080 DEMO_PASSWORD=... node scripts/seed.mjs
// Creates two local test accounts (if missing) and publishes demo events as the organizer.
// These are test accounts for a local demo only — change DEMO_PASSWORD for anything else.

const GATEWAY = process.env.TICKETRACE_GATEWAY ?? "http://localhost:8080";
const PASSWORD = process.env.DEMO_PASSWORD;
if (!PASSWORD) { console.error("Set DEMO_PASSWORD first (local demo accounts)."); process.exit(1); }
const ACCOUNTS = [
  { username: "demo_organizer", role: "organizer" },
  { username: "demo_buyer", role: "buyer" },
];

async function call(method, path, body, token) {
  const res = await fetch(GATEWAY + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

function at(daysFromNow, hour) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
}

const now = new Date().toISOString();
const EVENTS = [
  { name: "Aurora Nights: Live in Concert", venue: "Baku Crystal Hall", category: "concert", days: 12, hour: 17,
    description: "A night of atmospheric synth-pop under a full light show. Doors open one hour before the show.",
    sections: [["VIP", 20, 12000], ["A", 50, 6500], ["B", 50, 4500]] },
  { name: "Caspian Derby: Neftchi vs Qarabag", venue: "Tofiq Bahramov Stadium", category: "sports", days: 5, hour: 15,
    description: "The season's biggest derby. Family stand available in section C.",
    sections: [["A", 50, 3500], ["B", 50, 2500], ["C", 40, 1500]] },
  { name: "Hamlet — Modern Staging", venue: "Azerbaijan State Drama Theatre", category: "theatre", days: 20, hour: 16,
    description: "Shakespeare's tragedy reimagined in a minimalist, contemporary production. Running time 2h 40m.",
    sections: [["Stalls", 40, 5000], ["Balcony", 30, 3000]] },
  { name: "Stand-up Saturday", venue: "Old City Comedy Club", category: "comedy", days: 3, hour: 18,
    description: "Five comedians, one microphone, no mercy. 18+.",
    sections: [["Front", 16, 2500], ["Back", 30, 1500]] },
  { name: "DistSys Summit 2027", venue: "ADA University Conference Center", category: "conference", days: 45, hour: 6,
    description: "A day of talks on consensus, sagas and fault-tolerant systems, with hands-on workshops.",
    sections: [["Main", 50, 9900], ["Workshop", 24, 14900]] },
  { name: "Silk Road Summer Festival", venue: "Baku Boulevard Open Air", category: "festival", days: 70, hour: 12,
    description: "Three stages of music, food from twelve countries and late-night fireworks.",
    sections: [["GA", 50, 4000], ["Premium", 30, 8500]] },
];

async function main() {
  for (const acc of ACCOUNTS) {
    const r = await call("POST", "/auth/register", { ...acc, password: PASSWORD });
    if (r.status !== 201 && r.status !== 409) throw new Error(`register ${acc.username}: ${r.status} ${JSON.stringify(r.data)}`);
    console.log(`${acc.role.padEnd(9)} ${acc.username}: ${r.status === 201 ? "created" : "already exists"}`);
  }
  const login = await call("POST", "/auth/login", { username: "demo_organizer", password: PASSWORD });
  if (login.status !== 200) throw new Error(`login failed: ${login.status} ${JSON.stringify(login.data)}`);
  const token = login.data.access_token;

  const existing = (await call("GET", "/events")).data ?? [];
  for (const e of EVENTS) {
    if (existing.some((x) => x.name === e.name)) { console.log(`event exists: ${e.name}`); continue; }
    const r = await call("POST", "/events", {
      name: e.name, venue: e.venue, category: e.category, description: e.description,
      starts_at: at(e.days, e.hour), sale_opens_at: now,
      sections: e.sections.map(([section, seat_count, price_cents]) => ({ section, seat_count, price_cents })),
    }, token);
    if (r.status !== 201) throw new Error(`publish ${e.name}: ${r.status} ${JSON.stringify(r.data)}`);
    console.log(`published: ${e.name} (${r.data.event_id})`);
  }
}

main().catch((err) => { console.error(err.message); process.exit(1); });
