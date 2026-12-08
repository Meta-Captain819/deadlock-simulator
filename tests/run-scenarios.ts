/* Test-scenario runner for Deadlock Lab.
 * Created by Muzammil Mehdi, Murtaza and Muhammad Taha.
 * Run with:  npm test
 * Prints a pass/fail table and writes tests/results.json (used by the project report). */
import { writeFileSync } from "fs";
import { join } from "path";
import * as D from "../lib/deadlock";
import { PRESETS } from "../lib/presets";

interface Result { id: string; title: string; category: string; expected: string; actual: string; pass: boolean; ms: number }
const results: Result[] = [];
const preset = (id: string) => PRESETS.find((p) => p.id === id)!.build();
const pid = (s: D.SystemState, n: string) => s.processes.find((p) => p.name === n)!.id;
const rid = (s: D.SystemState, n: string) => s.resources.find((r) => r.name === n)!.id;
const names = (s: D.SystemState, ids: string[]) => ids.map((i) => D.procName(s, i));
const vec = (s: D.SystemState, v: Record<string, number>) =>
  Object.fromEntries(Object.entries(v).map(([k, n]) => [rid(s, k), n]));

function test(id: string, category: string, title: string, expected: string, fn: () => { actual: string; pass: boolean }) {
  const t0 = performance.now();
  let actual = "", pass = false;
  try { ({ actual, pass } = fn()); } catch (e) { actual = "EXCEPTION: " + (e as Error).message; }
  results.push({ id, title, category, expected, actual, pass, ms: +(performance.now() - t0).toFixed(2) });
}

const same = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join() === [...b].sort().join();

// ------------------------------------------------------------ detection on preset graphs
test("T01", "Detection", "Classic circular wait, 2 processes, single-instance", "Deadlock {P1, P2}; cycle P1→R2→P2→R1→P1", () => {
  const s = preset("two-proc"); const d = D.detectDeadlock(s); const c = D.findCycles(s);
  return { actual: `Deadlock {${names(s, d.deadlocked)}}; cycle=${c.hasCycle}; single-instance=${c.singleInstance}`, pass: same(names(s, d.deadlocked), ["P1", "P2"]) && c.hasCycle && c.singleInstance };
});
test("T02", "Detection", "Dining philosophers, 5 philosophers / 5 forks", "All 5 philosophers deadlocked", () => {
  const s = preset("philosophers"); const d = D.detectDeadlock(s);
  return { actual: `Deadlock {${names(s, d.deadlocked)}}`, pass: d.deadlocked.length === 5 };
});
test("T03", "Detection", "Cycle with multi-instance resources (no deadlock)", "Cycle present, no deadlock; all processes can finish", () => {
  const s = preset("cycle-no-deadlock"); const d = D.detectDeadlock(s); const c = D.findCycles(s);
  return { actual: `cycle=${c.hasCycle}; deadlocked={${names(s, d.deadlocked)}}; order ${names(s, d.sequence).join("→")}`, pass: c.hasCycle && d.deadlocked.length === 0 && d.sequence.length === 4 };
});
test("T04", "Detection", "Multi-instance deadlock (R1, R2 with 2 instances)", "Deadlock {P1, P2, P3}", () => {
  const s = preset("multi-deadlock"); const d = D.detectDeadlock(s);
  return { actual: `Deadlock {${names(s, d.deadlocked)}}`, pass: same(names(s, d.deadlocked), ["P1", "P2", "P3"]) };
});
test("T05", "Detection", "Silberschatz detection example before extra request", "No deadlock; every process can finish", () => {
  let s = preset("detection-textbook");
  s = D.removeEdge(s, "request", pid(s, "P2"), rid(s, "C")).state;
  const d = D.detectDeadlock(s);
  return { actual: `deadlocked={${names(s, d.deadlocked)}}; order ${names(s, d.sequence).join("→")}`, pass: d.deadlocked.length === 0 && d.sequence.length === 5 };
});
test("T06", "Detection", "Silberschatz detection example after P2 requests one more C", "Deadlock {P1, P2, P3, P4}; only P0 finishes", () => {
  const s = preset("detection-textbook"); const d = D.detectDeadlock(s);
  return { actual: `Deadlock {${names(s, d.deadlocked)}}; finished ${names(s, d.sequence)}`, pass: same(names(s, d.deadlocked), ["P1", "P2", "P3", "P4"]) && same(names(s, d.sequence), ["P0"]) };
});
test("T07", "Detection", "Waiting chain with no cycle", "No deadlock; order P3→P2→P1", () => {
  const s = preset("chain"); const d = D.detectDeadlock(s); const c = D.findCycles(s);
  return { actual: `cycle=${c.hasCycle}; deadlocked={${names(s, d.deadlocked)}}; order ${names(s, d.sequence).join("→")}`, pass: !c.hasCycle && d.deadlocked.length === 0 && names(s, d.sequence).join() === "P3,P2,P1" };
});

// ------------------------------------------------------------ Banker's
test("T08", "Banker's", "Safety algorithm on the textbook state (A=10,B=5,C=7)", "SAFE, sequence ⟨P1, P3, P4, P0, P2⟩", () => {
  const s = preset("bankers"); const r = D.safetyCheck(s);
  return { actual: `${r.safe ? "SAFE" : "UNSAFE"}, ⟨${names(s, r.sequence).join(", ")}⟩`, pass: r.safe && names(s, r.sequence).join() === "P1,P3,P4,P0,P2" };
});
let afterP1: D.SystemState;
test("T09", "Banker's", "P1 requests (1,0,2)", "Granted; new state safe", () => {
  const s = preset("bankers");
  const r = D.simulateRequest(s, pid(s, "P1"), vec(s, { A: 1, C: 2 }), "avoidance");
  afterP1 = r.state;
  const saf = D.safetyCheck(r.state);
  return { actual: `${r.messages[0]}`, pass: r.ok && /GRANTED/.test(r.messages[0]) && saf.safe };
});
test("T10", "Banker's", "Then P4 requests (3,3,0)", "Must wait: exceeds Available (2,3,0)", () => {
  const s = afterP1; const d = D.bankersRequest(s, pid(s, "P4"), vec(s, { A: 3, B: 3 }));
  return { actual: `${d.verdict}: ${d.reason}`, pass: d.verdict === "wait-unavailable" };
});
test("T11", "Banker's", "Then P0 requests (0,2,0)", "Must wait: resources free but resulting state unsafe", () => {
  const s = afterP1; const d = D.bankersRequest(s, pid(s, "P0"), vec(s, { B: 2 }));
  return { actual: `${d.verdict}: ${d.reason}`, pass: d.verdict === "wait-unsafe" };
});
test("T12", "Banker's", "Request beyond declared maximum (P3 asks for 3 A)", "Rejected as an error (exceeds need)", () => {
  const s = preset("bankers"); const d = D.bankersRequest(s, pid(s, "P3"), vec(s, { A: 3 }));
  return { actual: `${d.verdict}: ${d.reason}`, pass: d.verdict === "error" };
});

// ------------------------------------------------------------ dynamic simulation
function build2(maxClaims: boolean) {
  let s = D.emptyState();
  s = D.addProcess(s, 0, 0, "P1").state; s = D.addProcess(s, 0, 0, "P2").state;
  s = D.addResource(s, 1, 0, 0, "R1").state; s = D.addResource(s, 1, 0, 0, "R2").state;
  if (maxClaims) for (const p of ["P1", "P2"]) for (const r of ["R1", "R2"]) s = D.setMax(s, pid(s, p), rid(s, r), 1).state;
  return s;
}
test("T13", "Simulation", "Detection mode: P1←R1, P2←R2, P1 asks R2, P2 asks R1", "Both requests block → deadlock detected", () => {
  let s = build2(false); const log: string[] = [];
  for (const [p, r] of [["P1", "R1"], ["P2", "R2"], ["P1", "R2"], ["P2", "R1"]]) {
    const o = D.simulateRequest(s, pid(s, p), vec(s, { [r]: 1 }), "detection"); s = o.state; log.push(o.messages[0]);
  }
  const d = D.detectDeadlock(s);
  return { actual: `${log.slice(2).map((m) => m.split(" (")[0]).join("; ")} → deadlock {${names(s, d.deadlocked)}}`, pass: same(names(s, d.deadlocked), ["P1", "P2"]) };
});
test("T14", "Simulation", "Same request sequence in Avoidance (Banker's) mode", "P2's request for R2 is deferred (unsafe); no deadlock; both finish", () => {
  let s = build2(true); const log: string[] = [];
  for (const [p, r] of [["P1", "R1"], ["P2", "R2"], ["P1", "R2"]]) {
    const o = D.simulateRequest(s, pid(s, p), vec(s, { [r]: 1 }), "avoidance"); s = o.state; log.push(o.messages[0]);
  }
  const dl1 = D.detectDeadlock(s).deadlocked.length;
  s = D.finishProcess(s, pid(s, "P1"), "avoidance").state;
  const p2HasR2 = D.cell(s.allocation, pid(s, "P2"), rid(s, "R2")) === 1;
  s = D.finishProcess(s, pid(s, "P2"), "avoidance").state;
  const done = s.processes.every((p) => p.status === "finished");
  return { actual: `${/WAIT/.test(log[1]) ? "P2 waits (unsafe)" : log[1]}; deadlocks=${dl1}; P2 got R2 after P1 finished=${p2HasR2}; all finished=${done}`, pass: /WAIT/.test(log[1]) && dl1 === 0 && p2HasR2 && done };
});
test("T15", "Simulation", "Release wakes waiting processes in FIFO order", "P2 (waited first) is granted before P3", () => {
  let s = D.emptyState();
  for (const n of ["P1", "P2", "P3"]) s = D.addProcess(s, 0, 0, n).state;
  s = D.addResource(s, 1, 0, 0, "R").state;
  for (const n of ["P1", "P2", "P3"]) s = D.simulateRequest(s, pid(s, n), vec(s, { R: 1 }), "detection").state;
  const o = D.simulateRelease(s, pid(s, "P1"), vec(s, { R: 1 }), "detection");
  const holder = names(o.state, Object.keys(o.state.allocation));
  return { actual: `after release: R held by ${holder}; P3 waiting=${D.isBlocked(o.state, pid(s, "P3"))}`, pass: holder.join() === "P2" && D.isBlocked(o.state, pid(s, "P3")) };
});
test("T16", "Validation", "Invalid operations are rejected", "Over-request, over-release and request-while-blocked all refused", () => {
  let s = preset("two-proc");
  const a = D.simulateRequest(s, pid(s, "P1"), vec(s, { R1: 2 }), "detection").ok;
  const b = D.simulateRelease(s, pid(s, "P1"), vec(s, { R2: 1 }), "detection").ok;
  const c = D.simulateRequest(s, pid(s, "P1"), vec(s, { R1: 1 }), "detection").ok;
  const d = D.setInstances(s, rid(s, "R1"), 0).ok;
  return { actual: `over-request ok=${a}, over-release ok=${b}, blocked-request ok=${c}, instances<allocated ok=${d}`, pass: !a && !b && !c && !d };
});

// ------------------------------------------------------------ recovery
test("T17", "Recovery", "Every “resolves” suggestion actually removes the deadlock", "100% of resolving suggestions verified on all deadlocked presets", () => {
  let total = 0, okc = 0; const detail: string[] = [];
  for (const id of ["two-proc", "philosophers", "multi-deadlock", "detection-textbook"]) {
    const s = preset(id); const sug = D.suggestRecovery(s);
    for (const g of sug.filter((x) => x.resolves)) {
      total++;
      const r = D.applyActions(s, g.actions, "detection");
      if (r.ok && D.detectDeadlock(r.state).deadlocked.length === 0) okc++;
    }
    detail.push(`${id}: best = ${sug[0].title}`);
  }
  return { actual: `${okc}/${total} verified. ${detail.join("; ")}`, pass: total > 0 && okc === total };
});
test("T18", "Recovery", "Dining philosophers: preempt one fork", "Deadlock resolved, then all philosophers can eat and finish", () => {
  let s = preset("philosophers"); const best = D.suggestRecovery(s)[0];
  s = D.applyActions(s, best.actions, "detection").state;
  let guard = 0;
  while (D.activeProcesses(s).length && guard++ < 20) {
    const next = D.activeProcesses(s).find((p) => !D.isBlocked(s, p.id));
    if (!next) break;
    s = D.finishProcess(s, next.id, "detection").state;
  }
  return { actual: `applied “${best.title}”; finished ${s.processes.filter((p) => p.status === "finished").length}/5, terminated ${s.processes.filter((p) => p.status === "terminated").length}`, pass: s.processes.every((p) => p.status === "finished") };
});
test("T19", "Recovery", "Detection example: minimum-cost recovery", "Cheapest resolving action preempts instead of killing", () => {
  const s = preset("detection-textbook"); const sug = D.suggestRecovery(s);
  return { actual: `best: ${sug[0].title} (cost ${sug[0].cost}); ${sug.length} options`, pass: sug[0].kind === "preempt" && sug[0].resolves };
});

// ------------------------------------------------------------ randomised cross-checks
/** Independent oracle: graph reduction with random process order (reduction is order-independent). */
function oracle(s: D.SystemState, seed: number) {
  const rnd = D.mulberry32(seed);
  const work = D.available(s); const left = new Set(D.activeProcesses(s).map((p) => p.id));
  let progress = true;
  while (progress) {
    progress = false;
    const order = [...left].sort(() => rnd() - 0.5);
    for (const p of order) {
      if (s.resources.every((r) => D.cell(s.request, p, r.id) <= work[r.id])) {
        s.resources.forEach((r) => (work[r.id] += D.cell(s.allocation, p, r.id)));
        left.delete(p); progress = true;
      }
    }
  }
  return [...left].filter((p) => D.heldUnits(s, p) > 0);
}
test("T20", "Property", "Detection vs. independent random-order reduction (3,000 random graphs)", "Identical deadlocked sets in every case", () => {
  let mism = 0, dl = 0;
  for (let i = 1; i <= 3000; i++) {
    const s = D.randomState(3 + (i % 8), 2 + (i % 5), i);
    const a = D.detectDeadlock(s).deadlocked; if (a.length) dl++;
    if (!same(a, oracle(s, i * 7))) mism++;
  }
  return { actual: `${3000 - mism}/3000 agree (${dl} graphs contained a deadlock)`, pass: mism === 0 };
});
test("T21", "Property", "Cycle theorems on 3,000 random graphs", "No cycle ⇒ no deadlock; single-instance: cycle ⇔ deadlock", () => {
  let v1 = 0, v2 = 0, single = 0;
  for (let i = 1; i <= 3000; i++) {
    const s = D.randomState(3 + (i % 8), 2 + (i % 5), 9000 + i, i % 2 ? 1 : 4);
    const c = D.findCycles(s); const d = D.detectDeadlock(s);
    if (!c.hasCycle && d.deadlocked.length) v1++;
    if (c.singleInstance) { single++; if (c.hasCycle !== d.deadlocked.length > 0) v2++; }
  }
  return { actual: `violations: no-cycle rule ${v1}, single-instance rule ${v2} (${single} single-instance graphs)`, pass: v1 === 0 && v2 === 0 };
});
test("T22", "Property", "Safe sequences are executable (3,000 random states)", "Every reported safe sequence can run to completion claiming full Max", () => {
  let safe = 0, bad = 0;
  for (let i = 1; i <= 3000; i++) {
    const s = D.randomState(3 + (i % 7), 2 + (i % 4), 20000 + i);
    const r = D.safetyCheck(s); if (!r.safe) continue; safe++;
    const work = D.available(s);
    for (const p of r.sequence) {
      if (!s.resources.every((x) => r.need[p][x.id] <= work[x.id])) { bad++; break; }
      s.resources.forEach((x) => (work[x.id] += D.cell(s.allocation, p, x.id)));
    }
  }
  return { actual: `${safe} safe states checked, ${bad} invalid sequences`, pass: safe > 0 && bad === 0 };
});
test("T23", "Property", "Banker's never grants into an unsafe state (random request streams)", "0 unsafe states reached over 500 runs × 40 requests", () => {
  let unsafe = 0, grants = 0, waits = 0;
  for (let run = 1; run <= 500; run++) {
    const rnd = D.mulberry32(run);
    let s = D.emptyState();
    const nP = 4 + (run % 4), nR = 3;
    for (let r = 0; r < nR; r++) s = D.addResource(s, 3 + Math.floor(rnd() * 5), 0, 0).state;
    for (let p = 0; p < nP; p++) {
      s = D.addProcess(s, 0, 0).state;
      const id = s.processes[p].id;
      for (const r of s.resources) s = D.setMax(s, id, r.id, Math.floor(rnd() * (r.instances + 1))).state;
    }
    for (let k = 0; k < 40; k++) {
      const p = s.processes[Math.floor(rnd() * nP)];
      if (D.isBlocked(s, p.id)) continue;
      if (rnd() < 0.3 && D.heldUnits(s, p.id)) { s = D.finishProcess(s, p.id, "avoidance").state; s = D.restartProcess(s, p.id).state; continue; }
      const need = D.needMatrix(s).need[p.id];
      const req: D.Vec = {}; for (const r of s.resources) req[r.id] = Math.floor(rnd() * ((need[r.id] ?? 0) + 1));
      const o = D.simulateRequest(s, p.id, req, "avoidance");
      if (!o.ok) continue;
      if (/GRANTED/.test(o.messages[0])) grants++; else waits++;
      s = o.state;
      const probe = D.clone(s); probe.request = {}; // safety concerns granted allocations only
      if (!D.safetyCheck(probe).safe) unsafe++;
    }
  }
  return { actual: `${grants} grants, ${waits} deferred, ${unsafe} unsafe states`, pass: unsafe === 0 && grants > 0 };
});

// ------------------------------------------------------------ performance
const perf: { processes: number; resources: number; detectMs: number; cycleMs: number; safetyMs: number; recoveryMs: number }[] = [];
for (const n of [10, 50, 100, 250, 500]) {
  const s = D.randomState(n, Math.max(3, Math.floor(n / 4)), 777 + n);
  const time = (f: () => unknown, reps = 5) => { const t = performance.now(); for (let i = 0; i < reps; i++) f(); return +((performance.now() - t) / reps).toFixed(2); };
  perf.push({ processes: n, resources: Math.max(3, Math.floor(n / 4)), detectMs: time(() => D.detectDeadlock(s)), cycleMs: time(() => D.findCycles(s)), safetyMs: time(() => D.safetyCheck(s)), recoveryMs: n <= 100 ? time(() => D.suggestRecovery(s), 1) : -1 });
}
test("T24", "Performance", "Detection + safety on 500 processes / 125 resources", "Under 100 ms (interactive)", () => {
  const p = perf[perf.length - 1];
  return { actual: `detection ${p.detectMs} ms, cycles ${p.cycleMs} ms, safety ${p.safetyMs} ms`, pass: p.detectMs + p.safetyMs < 100 };
});

// ------------------------------------------------------------ output
const pad = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + "…" : s.padEnd(n));
console.log(`\n${pad("ID", 5)}${pad("Category", 12)}${pad("Scenario", 62)}Result`);
console.log("-".repeat(90));
for (const r of results) console.log(`${pad(r.id, 5)}${pad(r.category, 12)}${pad(r.title, 62)}${r.pass ? "PASS" : "FAIL"}`);
const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} scenarios passed`);
console.log("\nPerformance (ms):");
console.table(perf);
writeFileSync(join(__dirname, "results.json"), JSON.stringify({ generated: new Date().toISOString(), results, perf }, null, 2));
if (passed !== results.length) {
  for (const r of results.filter((x) => !x.pass)) console.log(`FAIL ${r.id}: expected ${r.expected} | got ${r.actual}`);
  process.exit(1);
}
