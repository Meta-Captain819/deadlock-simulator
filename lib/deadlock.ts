// Deadlock Lab — created by Muzammil Mehdi, Murtaza and Muhammad Taha (OS course project, BUITEMS).
// Core model + algorithms for the Resource-Allocation Graph (RAG) simulator.
// Pure functions only: every operation takes a state and returns a new state,
// so the UI can keep an undo history and the test-runner can reuse everything.

export type Mode = "detection" | "avoidance";
export type ProcStatus = "active" | "finished" | "terminated";
export type Vec = Record<string, number>;
export type Matrix = Record<string, Vec>;

export interface ProcessNode {
  id: string;
  name: string;
  x: number;
  y: number;
  status: ProcStatus;
  /** Maximum claim per resource (used by Banker's algorithm). */
  max: Vec;
}

export interface ResourceNode {
  id: string;
  name: string;
  instances: number;
  x: number;
  y: number;
}

export interface SystemState {
  processes: ProcessNode[];
  resources: ResourceNode[];
  /** allocation[pid][rid] = units of rid held by pid (assignment edges R -> P) */
  allocation: Matrix;
  /** request[pid][rid] = outstanding units pid is waiting for (request edges P -> R) */
  request: Matrix;
  /** logical time at which a process started waiting (FIFO grant order) */
  requestSince: Record<string, number>;
  clock: number;
  nextP: number;
  nextR: number;
}

export interface OpResult {
  state: SystemState;
  ok: boolean;
  messages: string[];
}

// ---------------------------------------------------------------- helpers

export const emptyState = (): SystemState => ({
  processes: [],
  resources: [],
  allocation: {},
  request: {},
  requestSince: {},
  clock: 0,
  nextP: 0,
  nextR: 0,
});

export const clone = (s: SystemState): SystemState => JSON.parse(JSON.stringify(s));

export const cell = (m: Matrix, p: string, r: string): number => m[p]?.[r] ?? 0;

function addCell(m: Matrix, p: string, r: string, delta: number) {
  const v = cell(m, p, r) + delta;
  if (!m[p]) m[p] = {};
  if (v <= 0) delete m[p][r];
  else m[p][r] = v;
  if (Object.keys(m[p]).length === 0) delete m[p];
}

const rowSum = (m: Matrix, p: string) => Object.values(m[p] ?? {}).reduce((a, b) => a + b, 0);

export const activeProcesses = (s: SystemState) => s.processes.filter((p) => p.status === "active");
export const procName = (s: SystemState, id: string) => s.processes.find((p) => p.id === id)?.name ?? id;
export const resName = (s: SystemState, id: string) => s.resources.find((r) => r.id === id)?.name ?? id;

export function fmtVec(s: SystemState, v: Vec): string {
  return "(" + s.resources.map((r) => v[r.id] ?? 0).join(", ") + ")";
}

function describeVec(s: SystemState, v: Vec): string {
  const parts = Object.entries(v)
    .filter(([, n]) => n > 0)
    .map(([r, n]) => `${resName(s, r)}×${n}`);
  return parts.length ? parts.join(", ") : "nothing";
}

export function available(s: SystemState): Vec {
  const av: Vec = {};
  for (const r of s.resources) {
    let used = 0;
    for (const p of s.processes) used += cell(s.allocation, p.id, r.id);
    av[r.id] = r.instances - used;
  }
  return av;
}

export const isBlocked = (s: SystemState, pid: string) => rowSum(s.request, pid) > 0;
export const heldUnits = (s: SystemState, pid: string) => rowSum(s.allocation, pid);

const leq = (a: Vec, b: Vec, keys: string[]) => keys.every((k) => (a[k] ?? 0) <= (b[k] ?? 0));

// ---------------------------------------------------------------- building the graph

export function addProcess(s0: SystemState, x = 200, y = 120, name?: string): OpResult {
  const s = clone(s0);
  const id = `p${s.nextP++}`;
  const label = name ?? `P${s.processes.length}`;
  s.processes.push({ id, name: label, x, y, status: "active", max: {} });
  return { state: s, ok: true, messages: [`Created process ${label}`] };
}

export function addResource(s0: SystemState, instances = 1, x = 200, y = 400, name?: string): OpResult {
  const s = clone(s0);
  const id = `r${s.nextR++}`;
  const label = name ?? `R${s.resources.length}`;
  s.resources.push({ id, name: label, instances: Math.max(1, Math.floor(instances)), x, y });
  return { state: s, ok: true, messages: [`Created resource ${label} with ${instances} instance(s)`] };
}

export function removeProcess(s0: SystemState, pid: string): OpResult {
  const s = clone(s0);
  const name = procName(s, pid);
  s.processes = s.processes.filter((p) => p.id !== pid);
  delete s.allocation[pid];
  delete s.request[pid];
  delete s.requestSince[pid];
  return { state: s, ok: true, messages: [`Deleted process ${name}`] };
}

export function removeResource(s0: SystemState, rid: string): OpResult {
  const s = clone(s0);
  const name = resName(s, rid);
  s.resources = s.resources.filter((r) => r.id !== rid);
  for (const m of [s.allocation, s.request]) for (const p of Object.keys(m)) addCell(m, p, rid, -Infinity);
  for (const p of s.processes) delete p.max[rid];
  return { state: s, ok: true, messages: [`Deleted resource ${name}`] };
}

export function renameNode(s0: SystemState, id: string, name: string): OpResult {
  const s = clone(s0);
  const n = s.processes.find((p) => p.id === id) ?? s.resources.find((r) => r.id === id);
  if (n) n.name = name.trim() || n.name;
  return { state: s, ok: true, messages: [] };
}

export function moveNode(s0: SystemState, id: string, x: number, y: number): SystemState {
  const s = { ...s0 };
  s.processes = s0.processes.map((p) => (p.id === id ? { ...p, x, y } : p));
  s.resources = s0.resources.map((r) => (r.id === id ? { ...r, x, y } : r));
  return s;
}

export function setInstances(s0: SystemState, rid: string, n: number): OpResult {
  const s = clone(s0);
  const r = s.resources.find((x) => x.id === rid);
  if (!r) return { state: s0, ok: false, messages: ["Unknown resource"] };
  const used = r.instances - available(s)[rid];
  if (n < Math.max(1, used))
    return { state: s0, ok: false, messages: [`${r.name} has ${used} unit(s) allocated; instances cannot go below that`] };
  r.instances = Math.floor(n);
  return { state: s, ok: true, messages: [`${r.name} now has ${r.instances} instance(s)`] };
}

export function setMax(s0: SystemState, pid: string, rid: string, n: number): OpResult {
  const s = clone(s0);
  const p = s.processes.find((x) => x.id === pid);
  const r = s.resources.find((x) => x.id === rid);
  if (!p || !r) return { state: s0, ok: false, messages: ["Unknown node"] };
  const v = Math.max(0, Math.min(Math.floor(n), r.instances));
  if (v === 0) delete p.max[rid];
  else p.max[rid] = v;
  return { state: s, ok: true, messages: [] };
}

/** Draw a request edge P -> R directly (graph editing; does not apply OS grant rules). */
export function drawRequestEdge(s0: SystemState, pid: string, rid: string, n = 1): OpResult {
  const s = clone(s0);
  const r = s.resources.find((x) => x.id === rid)!;
  const total = cell(s.allocation, pid, rid) + cell(s.request, pid, rid) + n;
  if (total > r.instances)
    return { state: s0, ok: false, messages: [`${procName(s, pid)} cannot request more than the ${r.instances} instance(s) of ${r.name} that exist`] };
  if (!isBlocked(s, pid)) s.requestSince[pid] = s.clock++;
  addCell(s.request, pid, rid, n);
  return { state: s, ok: true, messages: [`Request edge ${procName(s, pid)} → ${r.name} (+${n})`] };
}

/** Draw an assignment edge R -> P directly. Needs a free instance; also consumes a matching request. */
export function drawAssignEdge(s0: SystemState, rid: string, pid: string, n = 1): OpResult {
  const s = clone(s0);
  const av = available(s)[rid];
  if (av < n) return { state: s0, ok: false, messages: [`${resName(s, rid)} has no free instance to assign`] };
  addCell(s.allocation, pid, rid, n);
  const pending = cell(s.request, pid, rid);
  if (pending > 0) addCell(s.request, pid, rid, -Math.min(n, pending));
  if (!isBlocked(s, pid)) delete s.requestSince[pid];
  return { state: s, ok: true, messages: [`Assignment edge ${resName(s, rid)} → ${procName(s, pid)} (+${n})`] };
}

export function removeEdge(s0: SystemState, kind: "request" | "assign", pid: string, rid: string, n = Infinity): OpResult {
  const s = clone(s0);
  addCell(kind === "request" ? s.request : s.allocation, pid, rid, -n);
  if (!isBlocked(s, pid)) delete s.requestSince[pid];
  const msgs = [`Removed ${kind === "request" ? "request" : "assignment"} edge between ${procName(s, pid)} and ${resName(s, rid)}`];
  return { state: s, ok: true, messages: msgs };
}

// ---------------------------------------------------------------- algorithms

export interface TraceRow {
  step: number;
  pid: string;
  work: Vec; // work before this check
  demand: Vec; // request (detection) or need (safety)
  ok: boolean;
  workAfter?: Vec;
}

export interface DetectionResult {
  deadlocked: string[];
  /** waiting forever but holding nothing (blocked behind the deadlock) */
  blocked: string[];
  sequence: string[];
  trace: TraceRow[];
}

/**
 * Deadlock detection for multi-instance resources (Coffman et al. / Silberschatz §8.7).
 * Work = Available; repeatedly find an unfinished process whose Request <= Work,
 * pretend it runs to completion and returns its Allocation. Anything left is stuck.
 */
export function detectDeadlock(s: SystemState): DetectionResult {
  const procs = activeProcesses(s);
  const keys = s.resources.map((r) => r.id);
  const work = { ...available(s) };
  const finish: Record<string, boolean> = {};
  const sequence: string[] = [];
  const trace: TraceRow[] = [];
  let step = 0;
  let progress = true;
  while (progress) {
    progress = false;
    for (const p of procs) {
      if (finish[p.id]) continue;
      const demand = { ...(s.request[p.id] ?? {}) };
      const ok = leq(demand, work, keys);
      const row: TraceRow = { step: ++step, pid: p.id, work: { ...work }, demand, ok };
      if (ok) {
        for (const k of keys) work[k] += cell(s.allocation, p.id, k);
        row.workAfter = { ...work };
        finish[p.id] = true;
        sequence.push(p.id);
        progress = true;
      }
      if (trace.length < 400) trace.push(row);
    }
  }
  const stuck = procs.filter((p) => !finish[p.id]).map((p) => p.id);
  return {
    deadlocked: stuck.filter((pid) => heldUnits(s, pid) > 0),
    blocked: stuck.filter((pid) => heldUnits(s, pid) === 0),
    sequence,
    trace,
  };
}

export interface CycleResult {
  hasCycle: boolean;
  /** strongly-connected components with more than one node; ids are "P:pid" / "R:rid" */
  components: string[][];
  /** edge keys "P:pid>R:rid" or "R:rid>P:pid" lying on at least one cycle */
  cycleEdges: string[];
  /** one concrete cycle, for display */
  example: string[];
  singleInstance: boolean;
}

export const edgeKey = (from: string, to: string) => `${from}>${to}`;

/** Cycle analysis of the RAG using Tarjan's SCC algorithm. */
export function findCycles(s: SystemState): CycleResult {
  const adj = new Map<string, string[]>();
  const add = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, []);
    adj.get(a)!.push(b);
  };
  const act = activeProcesses(s);
  for (const p of act) {
    adj.set("P:" + p.id, adj.get("P:" + p.id) ?? []);
    for (const r of s.resources) {
      if (cell(s.request, p.id, r.id) > 0) add("P:" + p.id, "R:" + r.id);
      if (cell(s.allocation, p.id, r.id) > 0) add("R:" + r.id, "P:" + p.id);
    }
  }
  for (const r of s.resources) if (!adj.has("R:" + r.id)) adj.set("R:" + r.id, []);

  let index = 0;
  const idx = new Map<string, number>();
  const low = new Map<string, number>();
  const onStack = new Set<string>();
  const stack: string[] = [];
  const comps: string[][] = [];
  const strong = (v: string) => {
    idx.set(v, index);
    low.set(v, index++);
    stack.push(v);
    onStack.add(v);
    for (const w of adj.get(v) ?? []) {
      if (!idx.has(w)) {
        strong(w);
        low.set(v, Math.min(low.get(v)!, low.get(w)!));
      } else if (onStack.has(w)) low.set(v, Math.min(low.get(v)!, idx.get(w)!));
    }
    if (low.get(v) === idx.get(v)) {
      const comp: string[] = [];
      let w: string;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);
      if (comp.length > 1) comps.push(comp);
    }
  };
  for (const v of adj.keys()) if (!idx.has(v)) strong(v);

  const compOf = new Map<string, number>();
  comps.forEach((c, i) => c.forEach((v) => compOf.set(v, i)));
  const cycleEdges: string[] = [];
  for (const [v, ws] of adj)
    for (const w of ws) if (compOf.has(v) && compOf.get(v) === compOf.get(w)) cycleEdges.push(edgeKey(v, w));

  // one example cycle: shortest cycle through each node of the first component, keep the longest
  // (avoids showing a trivial P->R->P loop when a more informative cycle exists)
  let example: string[] = [];
  if (comps.length) {
    const inC = new Set(comps[0]);
    for (const start of [...comps[0]].sort()) {
      const prev = new Map<string, string>();
      const q = [start];
      let end: string | null = null;
      while (q.length && !end) {
        const v = q.shift()!;
        for (const w of adj.get(v) ?? []) {
          if (!inC.has(w)) continue;
          if (w === start) { end = v; break; }
          if (!prev.has(w)) { prev.set(w, v); q.push(w); }
        }
      }
      if (end) {
        const path = [end];
        while (path[0] !== start) path.unshift(prev.get(path[0])!);
        if (path.length + 1 > example.length) example = [...path, start];
      }
      if (example.length > 12) break;
    }
  }
  return {
    hasCycle: comps.length > 0,
    components: comps,
    cycleEdges,
    example,
    singleInstance: s.resources.every((r) => r.instances === 1),
  };
}

/** Wait-for graph (only meaningful when every resource has a single instance). */
export function waitForGraph(s: SystemState): [string, string][] {
  const edges: [string, string][] = [];
  for (const p of activeProcesses(s))
    for (const r of s.resources)
      if (cell(s.request, p.id, r.id) > 0)
        for (const q of activeProcesses(s))
          if (q.id !== p.id && cell(s.allocation, q.id, r.id) > 0) edges.push([p.id, q.id]);
  return edges;
}

export function needMatrix(s: SystemState): { need: Matrix; warnings: string[] } {
  const need: Matrix = {};
  const warnings: string[] = [];
  for (const p of activeProcesses(s)) {
    const hasMax = Object.keys(p.max).length > 0;
    need[p.id] = {};
    for (const r of s.resources) {
      const alloc = cell(s.allocation, p.id, r.id);
      const max = hasMax ? p.max[r.id] ?? 0 : alloc + cell(s.request, p.id, r.id);
      if (max < alloc) warnings.push(`${p.name}: allocation of ${r.name} (${alloc}) exceeds its max claim (${max})`);
      need[p.id][r.id] = Math.max(0, max - alloc);
    }
    if (!hasMax) warnings.push(`${p.name} has no max claim; assumed Max = Allocation + Request`);
  }
  return { need, warnings };
}

export interface SafetyResult {
  safe: boolean;
  sequence: string[];
  unfinished: string[];
  need: Matrix;
  trace: TraceRow[];
  warnings: string[];
}

/** Banker's safety algorithm (Dijkstra). */
export function safetyCheck(s: SystemState): SafetyResult {
  const procs = activeProcesses(s);
  const keys = s.resources.map((r) => r.id);
  const { need, warnings } = needMatrix(s);
  const work = { ...available(s) };
  const finish: Record<string, boolean> = {};
  const sequence: string[] = [];
  const trace: TraceRow[] = [];
  let step = 0;
  let progress = true;
  while (progress) {
    progress = false;
    for (const p of procs) {
      if (finish[p.id]) continue;
      const ok = leq(need[p.id], work, keys);
      const row: TraceRow = { step: ++step, pid: p.id, work: { ...work }, demand: { ...need[p.id] }, ok };
      if (ok) {
        for (const k of keys) work[k] += cell(s.allocation, p.id, k);
        row.workAfter = { ...work };
        finish[p.id] = true;
        sequence.push(p.id);
        progress = true;
      }
      if (trace.length < 400) trace.push(row);
    }
  }
  const unfinished = procs.filter((p) => !finish[p.id]).map((p) => p.id);
  return { safe: unfinished.length === 0, sequence, unfinished, need, trace, warnings };
}

export interface BankerDecision {
  verdict: "grant" | "wait-unavailable" | "wait-unsafe" | "error";
  reason: string;
  safety?: SafetyResult;
}

/** Banker's resource-request algorithm: decide whether `req` from `pid` may be granted now. */
export function bankersRequest(s: SystemState, pid: string, req: Vec): BankerDecision {
  const keys = s.resources.map((r) => r.id);
  const { need } = needMatrix(s);
  const p = s.processes.find((x) => x.id === pid);
  if (!p) return { verdict: "error", reason: "Unknown process" };
  if (!Object.keys(p.max).length)
    return { verdict: "error", reason: `${p.name} has no maximum claim; set Max before using Banker's algorithm` };
  if (!leq(req, need[pid], keys))
    return { verdict: "error", reason: `Request ${fmtVec(s, req)} exceeds ${p.name}'s remaining need ${fmtVec(s, need[pid])}` };
  const av = available(s);
  if (!leq(req, av, keys))
    return { verdict: "wait-unavailable", reason: `Request ${fmtVec(s, req)} exceeds Available ${fmtVec(s, av)}` };
  const t = clone(s);
  for (const k of keys) if (req[k]) addCell(t.allocation, pid, k, req[k]);
  const safety = safetyCheck(t);
  if (!safety.safe)
    return { verdict: "wait-unsafe", reason: `Granting would leave the system unsafe (${safety.unfinished.map((x) => procName(s, x)).join(", ")} could not finish)`, safety };
  return { verdict: "grant", reason: `Safe sequence after grant: ${safety.sequence.map((x) => procName(s, x)).join(" → ")}`, safety };
}

// ---------------------------------------------------------------- OS-style simulation

function normalise(s: SystemState, v: Vec): Vec {
  const out: Vec = {};
  for (const r of s.resources) {
    const n = Math.max(0, Math.floor(v[r.id] ?? 0));
    if (n > 0) out[r.id] = n;
  }
  return out;
}

/** Try to satisfy waiting processes in FIFO order after resources were freed. */
function grantPending(s: SystemState, mode: Mode, msgs: string[]) {
  const keys = s.resources.map((r) => r.id);
  let changed = true;
  while (changed) {
    changed = false;
    const waiting = activeProcesses(s)
      .filter((p) => isBlocked(s, p.id))
      .sort((a, b) => (s.requestSince[a.id] ?? 0) - (s.requestSince[b.id] ?? 0));
    for (const p of waiting) {
      const req = { ...s.request[p.id] };
      if (!leq(req, available(s), keys)) continue;
      if (mode === "avoidance" && Object.keys(p.max).length) {
        const probe = clone(s);
        delete probe.request[p.id];
        if (bankersRequest(probe, p.id, req).verdict !== "grant") continue;
      }
      for (const k of keys) if (req[k]) addCell(s.allocation, p.id, k, req[k]);
      delete s.request[p.id];
      delete s.requestSince[p.id];
      msgs.push(`Waiting request of ${p.name} for ${describeVec(s, req)} granted`);
      changed = true;
    }
  }
}

export function simulateRequest(s0: SystemState, pid: string, reqIn: Vec, mode: Mode): OpResult {
  const s = clone(s0);
  const p = s.processes.find((x) => x.id === pid);
  if (!p) return { state: s0, ok: false, messages: ["Select a process"] };
  if (p.status !== "active") return { state: s0, ok: false, messages: [`${p.name} is ${p.status}`] };
  const req = normalise(s, reqIn);
  if (!Object.keys(req).length) return { state: s0, ok: false, messages: ["Request is empty"] };
  if (isBlocked(s, pid))
    return { state: s0, ok: false, messages: [`${p.name} is blocked waiting for ${describeVec(s, s.request[pid])}; a blocked process cannot issue new requests`] };
  for (const r of s.resources)
    if ((req[r.id] ?? 0) + cell(s.allocation, pid, r.id) > r.instances)
      return { state: s0, ok: false, messages: [`${p.name} cannot hold more than the ${r.instances} instance(s) of ${r.name} in the system`] };

  const keys = s.resources.map((r) => r.id);
  if (mode === "avoidance") {
    const d = bankersRequest(s, pid, req);
    if (d.verdict === "error") return { state: s0, ok: false, messages: [`Banker's: ${d.reason}`] };
    if (d.verdict === "grant") {
      for (const k of keys) if (req[k]) addCell(s.allocation, pid, k, req[k]);
      return { state: s, ok: true, messages: [`GRANTED ${p.name} ${describeVec(s, req)}. ${d.reason}`] };
    }
    s.request[pid] = req;
    s.requestSince[pid] = s.clock++;
    return { state: s, ok: true, messages: [`${p.name} must WAIT: ${d.reason}`] };
  }
  if (leq(req, available(s), keys)) {
    for (const k of keys) if (req[k]) addCell(s.allocation, pid, k, req[k]);
    return { state: s, ok: true, messages: [`GRANTED ${p.name} ${describeVec(s, req)}`] };
  }
  s.request[pid] = req;
  s.requestSince[pid] = s.clock++;
  return { state: s, ok: true, messages: [`${p.name} BLOCKS waiting for ${describeVec(s, req)} (not enough free instances)`] };
}

export function simulateRelease(s0: SystemState, pid: string, relIn: Vec, mode: Mode): OpResult {
  const s = clone(s0);
  const p = s.processes.find((x) => x.id === pid);
  if (!p) return { state: s0, ok: false, messages: ["Select a process"] };
  const rel = normalise(s, relIn);
  if (!Object.keys(rel).length) return { state: s0, ok: false, messages: ["Nothing to release"] };
  if (isBlocked(s, pid))
    return { state: s0, ok: false, messages: [`${p.name} is blocked; a blocked process cannot run to release resources`] };
  for (const [r, n] of Object.entries(rel))
    if (n > cell(s.allocation, pid, r))
      return { state: s0, ok: false, messages: [`${p.name} only holds ${cell(s.allocation, pid, r)} unit(s) of ${resName(s, r)}`] };
  for (const [r, n] of Object.entries(rel)) addCell(s.allocation, pid, r, -n);
  const msgs = [`${p.name} released ${describeVec(s, rel)}`];
  grantPending(s, mode, msgs);
  return { state: s, ok: true, messages: msgs };
}

function endProcess(s0: SystemState, pid: string, mode: Mode, status: ProcStatus): OpResult {
  const s = clone(s0);
  const p = s.processes.find((x) => x.id === pid);
  if (!p) return { state: s0, ok: false, messages: ["Unknown process"] };
  const held = { ...(s.allocation[pid] ?? {}) };
  delete s.allocation[pid];
  delete s.request[pid];
  delete s.requestSince[pid];
  p.status = status;
  const verb = status === "terminated" ? "TERMINATED" : "finished";
  const msgs = [`${p.name} ${verb}, releasing ${describeVec(s, held)}`];
  grantPending(s, mode, msgs);
  return { state: s, ok: true, messages: msgs };
}

export const terminateProcess = (s: SystemState, pid: string, mode: Mode) => endProcess(s, pid, mode, "terminated");

export function finishProcess(s: SystemState, pid: string, mode: Mode): OpResult {
  if (isBlocked(s, pid)) return { state: s, ok: false, messages: [`${procName(s, pid)} is blocked and cannot run to completion`] };
  return endProcess(s, pid, mode, "finished");
}

export function restartProcess(s0: SystemState, pid: string): OpResult {
  const s = clone(s0);
  const p = s.processes.find((x) => x.id === pid);
  if (!p) return { state: s0, ok: false, messages: [] };
  p.status = "active";
  return { state: s, ok: true, messages: [`${p.name} restarted`] };
}

/** Resource preemption with rollback: take units from a victim; the victim must re-request them. */
export function preempt(s0: SystemState, pid: string, rid: string, n: number, mode: Mode): OpResult {
  const s = clone(s0);
  const held = cell(s.allocation, pid, rid);
  if (n < 1 || n > held) return { state: s0, ok: false, messages: [`${procName(s, pid)} holds ${held} unit(s) of ${resName(s, rid)}`] };
  addCell(s.allocation, pid, rid, -n);
  addCell(s.request, pid, rid, n);
  s.requestSince[pid] = s.clock++;
  const msgs = [`PREEMPTED ${resName(s, rid)}×${n} from ${procName(s, pid)} (rolled back; it re-queues for the resource)`];
  grantPending(s, mode, msgs);
  return { state: s, ok: true, messages: msgs };
}

// ---------------------------------------------------------------- recovery

export type RecoveryAction =
  | { type: "terminate"; pid: string }
  | { type: "preempt"; pid: string; rid: string; n: number };

export interface Suggestion {
  id: string;
  kind: "terminate" | "preempt" | "victim-set" | "abort-all";
  title: string;
  detail: string;
  resolves: boolean;
  cost: number;
  actions: RecoveryAction[];
}

export function applyActions(s0: SystemState, actions: RecoveryAction[], mode: Mode): OpResult {
  let s = s0;
  const msgs: string[] = [];
  for (const a of actions) {
    const r = a.type === "terminate" ? terminateProcess(s, a.pid, mode) : preempt(s, a.pid, a.rid, a.n, mode);
    if (!r.ok) return { state: s0, ok: false, messages: r.messages };
    s = r.state;
    msgs.push(...r.messages);
  }
  return { state: s, ok: true, messages: msgs };
}

/**
 * Recovery suggestions, cheapest first. Cost model (lower is better):
 *  - preemption: units preempted (work is rolled back, process survives)
 *  - termination: 3 + 2 × units held (all progress of the process is lost)
 */
export function suggestRecovery(s: SystemState, mode: Mode = "detection"): Suggestion[] {
  const det = detectDeadlock(s);
  if (!det.deadlocked.length) return [];
  const D = det.deadlocked;
  const out: Suggestion[] = [];
  const name = (p: string) => procName(s, p);
  const remaining = (actions: RecoveryAction[]) => {
    const r = applyActions(s, actions, mode);
    return r.ok ? detectDeadlock(r.state).deadlocked : D;
  };

  for (const pid of D) {
    const left = remaining([{ type: "terminate", pid }]);
    const held = heldUnits(s, pid);
    out.push({
      id: `t-${pid}`,
      kind: "terminate",
      title: `Terminate ${name(pid)}`,
      detail: `Releases ${describeVec(s, s.allocation[pid] ?? {})}. ` +
        (left.length ? `Still deadlocked: ${left.map(name).join(", ")}` : "Deadlock is resolved."),
      resolves: left.length === 0,
      cost: 3 + 2 * held,
      actions: [{ type: "terminate", pid }],
    });
  }

  // preemption: take what a deadlocked waiter needs from another deadlocked holder
  const av = available(s);
  for (const victim of D)
    for (const r of s.resources) {
      const held = cell(s.allocation, victim, r.id);
      if (!held) continue;
      for (const waiter of D) {
        if (waiter === victim) continue;
        const want = cell(s.request, waiter, r.id);
        if (!want) continue;
        const n = Math.min(held, Math.max(1, want - (av[r.id] ?? 0)));
        const acts: RecoveryAction[] = [{ type: "preempt", pid: victim, rid: r.id, n }];
        if (out.some((o) => o.id === `p-${victim}-${r.id}`)) continue;
        const left = remaining(acts);
        out.push({
          id: `p-${victim}-${r.id}`,
          kind: "preempt",
          title: `Preempt ${r.name}×${n} from ${name(victim)}`,
          detail: `Roll ${name(victim)} back and give ${r.name} to ${name(waiter)}. ` +
            (left.length ? `Still deadlocked: ${left.map(name).join(", ")}` : "Deadlock is resolved; no process is killed."),
          resolves: left.length === 0,
          cost: n,
          actions: acts,
        });
      }
    }

  // greedy minimum victim set when no single termination is enough
  if (!out.some((o) => o.kind === "terminate" && o.resolves)) {
    let cur = s;
    const victims: string[] = [];
    let left = D;
    while (left.length) {
      let best: { pid: string; left: string[] } | null = null;
      for (const pid of left) {
        const r = terminateProcess(cur, pid, mode);
        const l = detectDeadlock(r.state).deadlocked;
        if (!best || l.length < best.left.length || (l.length === best.left.length && heldUnits(cur, pid) < heldUnits(cur, best.pid)))
          best = { pid, left: l };
      }
      victims.push(best!.pid);
      cur = terminateProcess(cur, best!.pid, mode).state;
      left = best!.left;
    }
    if (victims.length < D.length)
      out.push({
        id: "victims",
        kind: "victim-set",
        title: `Terminate ${victims.map(name).join(" then ")}`,
        detail: `Smallest victim set found (${victims.length} of ${D.length} deadlocked processes), killed one at a time with detection re-run after each.`,
        resolves: true,
        cost: victims.reduce((a, p) => a + 3 + 2 * heldUnits(s, p), 0),
        actions: victims.map((pid) => ({ type: "terminate" as const, pid })),
      });
  }

  out.push({
    id: "all",
    kind: "abort-all",
    title: `Abort all deadlocked processes`,
    detail: `Terminate ${D.map(name).join(", ")}. Always works but loses the most work.`,
    resolves: true,
    cost: D.reduce((a, p) => a + 3 + 2 * heldUnits(s, p), 0) + 1,
    actions: D.map((pid) => ({ type: "terminate" as const, pid })),
  });

  return out.sort((a, b) => Number(b.resolves) - Number(a.resolves) || a.cost - b.cost);
}

/** Advice for an unsafe-but-not-yet-deadlocked state (avoidance view). */
export function unsafeAdvice(s: SystemState): string[] {
  const saf = safetyCheck(s);
  if (saf.safe) return [];
  const tips: string[] = [];
  const names = saf.unfinished.map((p) => procName(s, p)).join(", ");
  tips.push(`The state is UNSAFE: no order lets ${names} all finish if they claim their maximum. Deadlock is possible but not certain.`);
  tips.push(`Switch to Avoidance mode so Banker's algorithm makes further risky requests wait.`);
  const holders = saf.unfinished.slice().sort((a, b) => heldUnits(s, b) - heldUnits(s, a));
  if (holders[0]) tips.push(`Fastest way back to safety: let ${procName(s, holders[0])} release some of its ${heldUnits(s, holders[0])} held unit(s), or lower its maximum claim.`);
  return tips;
}

// ---------------------------------------------------------------- random generator (tests / demo)

export function mulberry32(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomState(nP: number, nR: number, seed = 1, maxInst = 4): SystemState {
  const rnd = mulberry32(seed);
  let s = emptyState();
  for (let i = 0; i < nR; i++) {
    const a = (2 * Math.PI * i) / nR;
    s = addResource(s, 1 + Math.floor(rnd() * maxInst), 500 + 120 * Math.cos(a), 300 + 120 * Math.sin(a)).state;
  }
  for (let i = 0; i < nP; i++) {
    const a = (2 * Math.PI * i) / nP;
    s = addProcess(s, 500 + 260 * Math.cos(a), 300 + 230 * Math.sin(a)).state;
  }
  // allocate randomly, then add random requests, then max = alloc + request + slack
  for (const p of s.processes)
    for (const r of s.resources)
      if (rnd() < 0.35) {
        const av = available(s)[r.id];
        if (av > 0) s = drawAssignEdge(s, r.id, p.id, 1 + Math.floor(rnd() * av)).state;
      }
  for (const p of s.processes)
    if (rnd() < 0.6) {
      const r = s.resources[Math.floor(rnd() * nR)];
      const room = r.instances - cell(s.allocation, p.id, r.id);
      if (room > 0) s = drawRequestEdge(s, p.id, r.id, 1 + Math.floor(rnd() * room)).state;
    }
  for (const p of s.processes)
    for (const r of s.resources) {
      const base = cell(s.allocation, p.id, r.id) + cell(s.request, p.id, r.id);
      const m = Math.min(r.instances, base + (rnd() < 0.3 ? 1 : 0));
      if (m > 0) p.max[r.id] = m;
    }
  return s;
}
