"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import Graph, { Selection, Tool } from "@/components/Graph";
import * as D from "@/lib/deadlock";
import { PRESETS } from "@/lib/presets";

type LogKind = "info" | "ok" | "warn" | "err";
interface LogEntry { t: string; text: string; kind: LogKind }
type Tab = "build" | "simulate" | "analyze" | "matrices" | "log";

const STORAGE_KEY = "rag-sim-v1";

function classify(msg: string): LogKind {
  if (/DEADLOCK|TERMINATED|PREEMPTED|BLOCKS|WAIT|cannot|exceeds|unsafe/i.test(msg)) return /cannot|exceeds|Unknown|empty/i.test(msg) ? "err" : "warn";
  if (/GRANTED|granted|finished|released|resolved/i.test(msg)) return "ok";
  return "info";
}

export default function Home() {
  const [state, setState] = useState<D.SystemState>(() => PRESETS[1].build());
  const [history, setHistory] = useState<D.SystemState[]>([]);
  const [mode, setMode] = useState<D.Mode>("detection");
  const [tool, setTool] = useState<Tool>("select");
  const [sel, setSel] = useState<Selection>(null);
  const [pendingFrom, setPendingFrom] = useState<{ type: "process" | "resource"; id: string } | null>(null);
  const [tab, setTab] = useState<Tab>("analyze");
  const [log, setLog] = useState<LogEntry[]>([]);
  const [toast, setToast] = useState<{ text: string; kind: LogKind } | null>(null);
  const [anim, setAnim] = useState<{ algo: "detect" | "safety"; k: number } | null>(null);
  const [focusPid, setFocusPid] = useState<string | null>(null);
  const [presetId, setPresetId] = useState("two-proc");
  const [showHelp, setShowHelp] = useState(false);

  // ---- persistence (per-viewer convenience only)
  useEffect(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw);
        if (saved?.state?.processes) { setState(saved.state); setMode(saved.mode ?? "detection"); setPresetId(""); }
      }
    } catch { /* storage unavailable */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ state, mode })); } catch { /* ignore */ }
  }, [state, mode]);

  const addLog = useCallback((msgs: string[], forced?: LogKind) => {
    if (!msgs.length) return;
    const t = new Date().toLocaleTimeString();
    setLog((l) => [...msgs.map((text) => ({ t, text, kind: forced ?? classify(text) })).reverse(), ...l].slice(0, 300));
    setToast({ text: msgs[msgs.length - 1], kind: forced ?? classify(msgs[msgs.length - 1]) });
  }, []);

  const commit = useCallback((r: D.OpResult) => {
    if (!r.ok) { addLog(r.messages, "err"); return false; }
    setHistory((h) => [...h.slice(-80), state]);
    setState(r.state);
    setAnim(null);
    addLog(r.messages);
    return true;
  }, [state, addLog]);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(null), 4200); return () => clearTimeout(t); }, [toast]);

  const undo = () => {
    if (!history.length) return;
    setState(history[history.length - 1]);
    setHistory((h) => h.slice(0, -1));
    setAnim(null);
    addLog(["Undo"], "info");
  };

  const loadPreset = (id: string) => {
    const p = PRESETS.find((x) => x.id === id);
    if (!p) return;
    setHistory((h) => [...h, state]);
    setState(p.build());
    setPresetId(id);
    setSel(null); setPendingFrom(null); setAnim(null);
    if (id === "bankers") setMode("avoidance");
    addLog([`Loaded scenario: ${p.name}`], "info");
  };

  // ---- live analysis
  const det = useMemo(() => D.detectDeadlock(state), [state]);
  const cyc = useMemo(() => D.findCycles(state), [state]);
  const saf = useMemo(() => D.safetyCheck(state), [state]);
  const suggestions = useMemo(() => D.suggestRecovery(state, mode), [state, mode]);
  const advice = useMemo(() => (det.deadlocked.length ? [] : D.unsafeAdvice(state)), [state, det]);
  const anyMax = state.processes.some((p) => Object.keys(p.max).length > 0);

  // animation of a finish sequence
  useEffect(() => {
    if (!anim) return;
    const seq = anim.algo === "detect" ? det.sequence : saf.sequence;
    if (anim.k >= seq.length) return;
    const t = setTimeout(() => setAnim((a) => (a ? { ...a, k: a.k + 1 } : a)), 850);
    return () => clearTimeout(t);
  }, [anim, det.sequence, saf.sequence]);
  const finished: Record<string, number> = {};
  if (anim) (anim.algo === "detect" ? det.sequence : saf.sequence).slice(0, anim.k).forEach((p, i) => (finished[p] = i + 1));

  const name = (pid: string) => D.procName(state, pid);
  const rname = (rid: string) => D.resName(state, rid);

  // ---- canvas interactions
  const onBackground = (x: number, y: number) => {
    if (tool === "process") commit(D.addProcess(state, x, y, `P${state.nextP}`));
    else if (tool === "resource") commit(D.addResource(state, 1, x, y, `R${state.nextR}`));
    setSel(null); setPendingFrom(null);
  };
  const onNode = (type: "process" | "resource", id: string) => {
    if (tool === "delete") { commit(type === "process" ? D.removeProcess(state, id) : D.removeResource(state, id)); setSel(null); return; }
    if (tool === "edge") {
      if (!pendingFrom) { setPendingFrom({ type, id }); return; }
      if (pendingFrom.type === type) { setPendingFrom({ type, id }); addLog(["An edge must join a process and a resource"], "warn"); return; }
      if (pendingFrom.type === "process") commit(D.drawRequestEdge(state, pendingFrom.id, id));
      else commit(D.drawAssignEdge(state, pendingFrom.id, id));
      setPendingFrom(null);
      return;
    }
    setSel({ type, id });
    if (type === "process") setSimPid(id);
    if (tab === "log" || tab === "matrices") setTab("build");
  };
  const onEdge = (kind: "request" | "assign", pid: string, rid: string) => {
    if (tool === "delete") { commit(D.removeEdge(state, kind, pid, rid)); return; }
    setSel({ type: "edge", kind, pid, rid });
    setTab("build");
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).tagName === "INPUT" || (e.target as HTMLElement).tagName === "SELECT") return;
      if (e.key === "Escape") { setPendingFrom(null); setSel(null); setTool("select"); }
      if ((e.ctrlKey || e.metaKey) && e.key === "z") { e.preventDefault(); undo(); }
      if ((e.key === "Delete" || e.key === "Backspace") && sel) {
        if (sel.type === "edge") commit(D.removeEdge(state, sel.kind, sel.pid, sel.rid));
        else commit(sel.type === "process" ? D.removeProcess(state, sel.id) : D.removeResource(state, sel.id));
        setSel(null);
      }
      const map: Record<string, Tool> = { v: "select", p: "process", r: "resource", e: "edge", d: "delete" };
      if (!e.ctrlKey && !e.metaKey && map[e.key]) { setTool(map[e.key]); setPendingFrom(null); }
    };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  });

  // ---- simulate tab state
  const [simPid, setSimPid] = useState<string>("");
  const [vec, setVec] = useState<D.Vec>({});
  const [whatIf, setWhatIf] = useState<string | null>(null);
  const activeProcs = D.activeProcesses(state);
  const simP = state.processes.find((p) => p.id === simPid) ? simPid : activeProcs[0]?.id ?? "";

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ state, mode }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "rag-scenario.json";
    a.click();
  };
  const importJson = (f: File) => {
    f.text().then((txt) => {
      try {
        const d = JSON.parse(txt);
        if (!d.state?.processes) throw new Error("not a scenario file");
        setHistory((h) => [...h, state]);
        setState(d.state); setMode(d.mode ?? "detection");
        addLog([`Imported ${f.name}`], "info");
      } catch (e) { addLog([`Import failed: ${(e as Error).message}`], "err"); }
    });
  };

  // ---- status banner
  let status: { kind: string; title: string; sub: string };
  if (det.deadlocked.length)
    status = { kind: "dead", title: `DEADLOCK — ${det.deadlocked.map(name).join(", ")}`, sub: cyc.example.length ? `Cycle: ${cyc.example.map((n) => (n.startsWith("P:") ? name(n.slice(2)) : rname(n.slice(2)))).join(" → ")}` : "Processes can never proceed" };
  else if (!saf.safe && anyMax)
    status = { kind: "unsafe", title: "No deadlock — but UNSAFE state", sub: `Banker's: ${saf.unfinished.map(name).join(", ")} may not finish if they claim their maximum` };
  else if (cyc.hasCycle)
    status = { kind: "cycle", title: "Cycle present, no deadlock", sub: "Multi-instance resources: a cycle is necessary but not sufficient for deadlock" };
  else
    status = { kind: "ok", title: anyMax ? "No deadlock — SAFE state" : "No deadlock", sub: det.sequence.length ? `Completion order: ${det.sequence.map(name).join(" → ")}` : "Add processes and resources to begin" };

  const selected = sel && sel.type !== "edge" ? (sel.type === "process" ? state.processes.find((p) => p.id === sel.id) : state.resources.find((r) => r.id === sel.id)) : null;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo">⟲</span>
          <div>
            <h1>Deadlock Lab</h1>
            <p>OS project · by Muzammil Mehdi, Murtaza &amp; Muhammad Taha</p>
          </div>
        </div>
        <div className="controls">
          <div className="seg" title="Detection: OS grants whenever possible and detects deadlock afterwards. Avoidance: Banker's algorithm only grants requests that keep the system safe.">
            <button className={mode === "detection" ? "on" : ""} onClick={() => setMode("detection")}>Detection</button>
            <button className={mode === "avoidance" ? "on" : ""} onClick={() => setMode("avoidance")}>Avoidance (Banker&apos;s)</button>
          </div>
          <select value={presetId} onChange={(e) => loadPreset(e.target.value)} aria-label="Scenario">
            <option value="" disabled>Load scenario…</option>
            {PRESETS.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button className="ghost" onClick={() => { commit({ state: D.randomState(6, 4, Date.now() % 100000), ok: true, messages: ["Generated a random scenario"] }); setPresetId(""); }}>Random</button>
          <button className="ghost" onClick={undo} disabled={!history.length} title="Ctrl+Z">Undo</button>
          <button className="ghost" onClick={exportJson}>Export</button>
          <label className="ghost file">Import<input type="file" accept="application/json" onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} /></label>
          <button className="ghost" onClick={() => setShowHelp(true)}>Help</button>
        </div>
      </header>

      <main className="workspace">
        <section className="canvas-col">
          <div className={`status status-${status.kind}`}>
            <div className="status-dot" />
            <div>
              <strong>{status.title}</strong>
              <span>{status.sub}</span>
            </div>
            <div className="mode-tag">{mode === "detection" ? "Detection mode" : "Avoidance mode"}</div>
          </div>

          <div className="canvas-wrap">
            <div className="toolbar">
              {([
                ["select", "↖", "Select / move (V)"],
                ["process", "◯", "Add process (P)"],
                ["resource", "▭", "Add resource (R)"],
                ["edge", "→", "Draw edge (E): process→resource = request, resource→process = assign"],
                ["delete", "✕", "Delete node/edge (D)"],
              ] as [Tool, string, string][]).map(([t, icon, title]) => (
                <button key={t} className={tool === t ? "on" : ""} title={title} onClick={() => { setTool(t); setPendingFrom(null); }}>
                  <span>{icon}</span><small>{t === "select" ? "Move" : t === "process" ? "+ Process" : t === "resource" ? "+ Resource" : t === "edge" ? "Edge" : "Delete"}</small>
                </button>
              ))}
            </div>
            <Graph
              state={state} det={det} cyc={cyc} tool={tool} selection={sel} pendingFrom={pendingFrom}
              finished={finished} focusPid={focusPid}
              onBackground={onBackground} onNode={onNode} onEdge={onEdge}
              onMove={(id, x, y) => setState((s) => D.moveNode(s, id, x, y))}
            />
            {tool === "edge" && (
              <div className="hint">{pendingFrom ? `From ${pendingFrom.type === "process" ? name(pendingFrom.id) : rname(pendingFrom.id)} — now click a ${pendingFrom.type === "process" ? "resource (request edge)" : "process (assignment edge)"}` : "Click a process then a resource for a request edge, or a resource then a process for an assignment edge"}</div>
            )}
            {(tool === "process" || tool === "resource") && <div className="hint">Click on the canvas to place a {tool}</div>}
            <div className="legend">
              <span><i className="lg-proc" />Process</span>
              <span><i className="lg-res" />Resource (dots = instances, filled = held)</span>
              <span><i className="lg-req" />Request P→R</span>
              <span><i className="lg-asg" />Assignment R→P</span>
              <span><i className="lg-dead" />Deadlocked</span>
              <span><i className="lg-wait" />Waiting</span>
            </div>
          </div>
        </section>

        <aside className="panel">
          <nav className="tabs">
            {(["build", "simulate", "analyze", "matrices", "log"] as Tab[]).map((t) => (
              <button key={t} className={tab === t ? "on" : ""} onClick={() => setTab(t)}>
                {t[0].toUpperCase() + t.slice(1)}
                {t === "analyze" && det.deadlocked.length > 0 && <em className="pip" />}
              </button>
            ))}
          </nav>

          <div className="panel-body">
            {tab === "build" && (
              <>
                <div className="row gap">
                  <button onClick={() => commit(D.addProcess(state, 120 + (state.processes.length % 7) * 130, 110, `P${state.nextP}`))}>+ Process</button>
                  <button onClick={() => commit(D.addResource(state, 1, 120 + (state.resources.length % 7) * 130, 470, `R${state.nextR}`))}>+ Resource</button>
                </div>

                {selected && sel?.type === "process" && "status" in selected && (
                  <div className="card inspector">
                    <h3>Process {selected.name}</h3>
                    <label>Name<input value={selected.name} onChange={(e) => setState(D.renameNode(state, selected.id, e.target.value).state)} /></label>
                    <p className="muted">Status: {selected.status}{det.deadlocked.includes(selected.id) ? " · deadlocked" : D.isBlocked(state, selected.id) ? " · waiting" : ""}</p>
                    <h4>Maximum claim (for Banker&apos;s)</h4>
                    <div className="vec-grid">
                      {state.resources.map((r) => (
                        <label key={r.id}>{r.name}
                          <input type="number" min={0} max={r.instances} value={selected.max[r.id] ?? 0}
                            onChange={(e) => commit(D.setMax(state, selected.id, r.id, +e.target.value))} />
                        </label>
                      ))}
                    </div>
                    <div className="row gap">
                      {selected.status !== "active" && <button onClick={() => commit(D.restartProcess(state, selected.id))}>Restart</button>}
                      <button className="danger" onClick={() => { commit(D.removeProcess(state, selected.id)); setSel(null); }}>Delete process</button>
                    </div>
                  </div>
                )}
                {selected && sel?.type === "resource" && "instances" in selected && (
                  <div className="card inspector">
                    <h3>Resource {selected.name}</h3>
                    <label>Name<input value={selected.name} onChange={(e) => setState(D.renameNode(state, selected.id, e.target.value).state)} /></label>
                    <label>Instances<input type="number" min={1} max={50} value={selected.instances} onChange={(e) => commit(D.setInstances(state, selected.id, +e.target.value))} /></label>
                    <p className="muted">Available now: {D.available(state)[selected.id]}</p>
                    <button className="danger" onClick={() => { commit(D.removeResource(state, selected.id)); setSel(null); }}>Delete resource</button>
                  </div>
                )}
                {sel?.type === "edge" && (
                  <div className="card inspector">
                    <h3>{sel.kind === "request" ? "Request edge" : "Assignment edge"}</h3>
                    <p>{sel.kind === "request" ? `${name(sel.pid)} → ${rname(sel.rid)}` : `${rname(sel.rid)} → ${name(sel.pid)}`} · {D.cell(sel.kind === "request" ? state.request : state.allocation, sel.pid, sel.rid)} unit(s)</p>
                    <div className="row gap">
                      <button onClick={() => commit(sel.kind === "request" ? D.drawRequestEdge(state, sel.pid, sel.rid) : D.drawAssignEdge(state, sel.rid, sel.pid))}>+1 unit</button>
                      <button onClick={() => commit(D.removeEdge(state, sel.kind, sel.pid, sel.rid, 1))}>−1 unit</button>
                      <button className="danger" onClick={() => { commit(D.removeEdge(state, sel.kind, sel.pid, sel.rid)); setSel(null); }}>Delete</button>
                    </div>
                  </div>
                )}

                <div className="card">
                  <h3>Processes <span className="count">{state.processes.length}</span></h3>
                  <table className="list">
                    <thead><tr><th>Name</th><th>Holds</th><th>Waits for</th><th>State</th></tr></thead>
                    <tbody>
                      {state.processes.map((p) => (
                        <tr key={p.id} className={sel?.type === "process" && sel.id === p.id ? "sel" : ""} onClick={() => setSel({ type: "process", id: p.id })}>
                          <td><b>{p.name}</b></td>
                          <td>{Object.entries(state.allocation[p.id] ?? {}).map(([r, n]) => `${rname(r)}×${n}`).join(", ") || "—"}</td>
                          <td>{Object.entries(state.request[p.id] ?? {}).map(([r, n]) => `${rname(r)}×${n}`).join(", ") || "—"}</td>
                          <td><span className={`chip st-${p.status !== "active" ? p.status : det.deadlocked.includes(p.id) ? "deadlocked" : D.isBlocked(state, p.id) ? "waiting" : "running"}`}>{p.status !== "active" ? p.status : det.deadlocked.includes(p.id) ? "deadlocked" : D.isBlocked(state, p.id) ? "waiting" : "running"}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="card">
                  <h3>Resources <span className="count">{state.resources.length}</span></h3>
                  <table className="list">
                    <thead><tr><th>Name</th><th>Instances</th><th>Available</th></tr></thead>
                    <tbody>
                      {state.resources.map((r) => (
                        <tr key={r.id} className={sel?.type === "resource" && sel.id === r.id ? "sel" : ""} onClick={() => setSel({ type: "resource", id: r.id })}>
                          <td><b>{r.name}</b></td><td>{r.instances}</td><td>{D.available(state)[r.id]}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="muted small">Drawing edges edits the graph directly. Use the <b>Simulate</b> tab to issue requests the way an OS would (grant, block, or Banker&apos;s check).</p>
              </>
            )}

            {tab === "simulate" && (
              <>
                <div className="card">
                  <h3>Issue a request / release</h3>
                  <label>Process
                    <select value={simP} onChange={(e) => { setSimPid(e.target.value); setWhatIf(null); }}>
                      {state.processes.map((p) => <option key={p.id} value={p.id}>{p.name}{p.status !== "active" ? ` (${p.status})` : D.isBlocked(state, p.id) ? " (waiting)" : ""}</option>)}
                    </select>
                  </label>
                  <h4>Units per resource</h4>
                  <div className="vec-grid">
                    {state.resources.map((r) => (
                      <label key={r.id}>{r.name}
                        <input type="number" min={0} max={r.instances} value={vec[r.id] ?? 0} onChange={(e) => { setVec({ ...vec, [r.id]: Math.max(0, +e.target.value) }); setWhatIf(null); }} />
                      </label>
                    ))}
                  </div>
                  <div className="row gap wrap">
                    <button className="primary" disabled={!simP} onClick={() => commit(D.simulateRequest(state, simP, vec, mode))}>Request</button>
                    <button disabled={!simP} onClick={() => commit(D.simulateRelease(state, simP, vec, mode))}>Release</button>
                    <button disabled={!simP} onClick={() => {
                      const d = D.bankersRequest(state, simP, vec);
                      setWhatIf(`${d.verdict === "grant" ? "✔ Would be GRANTED" : d.verdict === "error" ? "✖ Invalid" : "⏸ Would WAIT"} — ${d.reason}`);
                    }}>Banker&apos;s what-if</button>
                    <button className="ghost" onClick={() => setVec({})}>Clear</button>
                  </div>
                  {whatIf && <p className="whatif">{whatIf}</p>}
                  <p className="muted small">{mode === "detection"
                    ? "Detection mode: a request is granted whenever enough instances are free, otherwise the process blocks. Deadlocks are allowed to happen and are detected afterwards."
                    : "Avoidance mode: Banker's algorithm grants a request only if the resulting state is safe; otherwise the process waits even if instances are free."}</p>
                </div>
                <div className="card">
                  <h3>Process lifecycle</h3>
                  <div className="row gap wrap">
                    <button disabled={!simP} onClick={() => commit(D.finishProcess(state, simP, mode))}>Run to completion</button>
                    <button className="danger" disabled={!simP} onClick={() => commit(D.terminateProcess(state, simP, mode))}>Terminate</button>
                    <button disabled={!simP} onClick={() => commit(D.restartProcess(state, simP))}>Restart</button>
                  </div>
                  <p className="muted small">Finishing or terminating a process releases everything it holds; waiting processes are then served first-come-first-served.</p>
                </div>
                <div className="card">
                  <h3>Recent events</h3>
                  <ul className="log compact">{log.slice(0, 6).map((l, i) => <li key={i} className={l.kind}>{l.text}</li>)}</ul>
                </div>
              </>
            )}

            {tab === "analyze" && (
              <>
                <div className={`card verdict ${det.deadlocked.length ? "bad" : "good"}`}>
                  <div className="card-head">
                    <h3>Deadlock detection</h3>
                    <button onClick={() => { setAnim({ algo: "detect", k: 0 }); addLog([`Ran detection: ${det.deadlocked.length ? "DEADLOCK among " + det.deadlocked.map(name).join(", ") : "no deadlock"}`]); }}>▶ Run &amp; animate</button>
                  </div>
                  <p className="big">{det.deadlocked.length ? `Deadlocked: ${det.deadlocked.map(name).join(", ")}` : "No deadlock"}</p>
                  {det.blocked.length > 0 && <p className="muted">Also stuck (holding nothing, waiting on deadlocked processes): {det.blocked.map(name).join(", ")}</p>}
                  {det.sequence.length > 0 && <div className="seq">Can finish: {det.sequence.map((p, i) => <span key={p} className="chip ok" onMouseEnter={() => setFocusPid(p)} onMouseLeave={() => setFocusPid(null)}>{i + 1}. {name(p)}</span>)}</div>}
                  <Trace rows={det.trace} label="Request" state={state} onFocus={setFocusPid} />
                </div>

                <div className="card">
                  <h3>Graph cycles</h3>
                  {cyc.hasCycle ? (
                    <>
                      <p>Cycle found: <b>{cyc.example.map((n) => (n.startsWith("P:") ? name(n.slice(2)) : rname(n.slice(2)))).join(" → ")}</b></p>
                      <p className="muted small">{cyc.singleInstance
                        ? "Every resource has one instance, so a cycle ⇔ deadlock."
                        : det.deadlocked.length ? "Multi-instance resources: here the cycle does lead to deadlock (confirmed by the detection algorithm)." : "Multi-instance resources: a cycle alone does not mean deadlock — the detection algorithm shows the processes can still finish."}</p>
                    </>
                  ) : <p>No cycle in the resource-allocation graph, so no deadlock is possible right now.</p>}
                  {cyc.singleInstance && D.waitForGraph(state).length > 0 && (
                    <p className="muted small">Wait-for graph: {D.waitForGraph(state).map(([a, b]) => `${name(a)}→${name(b)}`).join(", ")}</p>
                  )}
                </div>

                <div className={`card verdict ${saf.safe ? "good" : "warn"}`}>
                  <div className="card-head">
                    <h3>Banker&apos;s safety algorithm</h3>
                    <button onClick={() => { setAnim({ algo: "safety", k: 0 }); addLog([`Ran safety check: ${saf.safe ? "SAFE" : "UNSAFE"}`]); }}>▶ Run &amp; animate</button>
                  </div>
                  <p className="big">{saf.safe ? "SAFE state" : "UNSAFE state"}</p>
                  {saf.sequence.length > 0 && <div className="seq">{saf.safe ? "Safe sequence:" : "Partial:"} {saf.sequence.map((p, i) => <span key={p} className="chip ok" onMouseEnter={() => setFocusPid(p)} onMouseLeave={() => setFocusPid(null)}>{i + 1}. {name(p)}</span>)}</div>}
                  {!saf.safe && <p className="muted">Cannot guarantee completion of: {saf.unfinished.map(name).join(", ")}</p>}
                  {saf.warnings.length > 0 && <details className="warns"><summary>{saf.warnings.length} note(s)</summary><ul>{saf.warnings.map((w, i) => <li key={i}>{w}</li>)}</ul></details>}
                  <Trace rows={saf.trace} label="Need" state={state} onFocus={setFocusPid} />
                </div>

                {suggestions.length > 0 && (
                  <div className="card recovery">
                    <h3>Recovery suggestions</h3>
                    <p className="muted small">Ranked by cost: preemption rolls a process back (keeps it alive); termination loses all its work.</p>
                    {suggestions.slice(0, 7).map((s, i) => (
                      <div key={s.id} className={`sugg ${s.resolves ? "" : "partial"}`}>
                        <div>
                          <b>{i === 0 && s.resolves ? "★ " : ""}{s.title}</b>
                          <span className={`chip ${s.kind}`}>{s.kind === "victim-set" ? "terminate set" : s.kind}</span>
                          <p>{s.detail}</p>
                          <small>cost {s.cost}{s.resolves ? " · resolves deadlock" : " · partial"}</small>
                        </div>
                        <button className={s.resolves ? "primary" : ""} onClick={() => commit(D.applyActions(state, s.actions, mode))}>Apply</button>
                      </div>
                    ))}
                  </div>
                )}
                {advice.length > 0 && (
                  <div className="card">
                    <h3>Avoiding a future deadlock</h3>
                    <ul className="advice">{advice.map((a, i) => <li key={i}>{a}</li>)}</ul>
                  </div>
                )}
              </>
            )}

            {tab === "matrices" && <Matrices state={state} need={saf.need} />}

            {tab === "log" && (
              <div className="card">
                <div className="card-head"><h3>Event log</h3><button className="ghost" onClick={() => setLog([])}>Clear</button></div>
                {log.length === 0 ? <p className="muted">No events yet.</p> : <ul className="log">{log.map((l, i) => <li key={i} className={l.kind}><time>{l.t}</time>{l.text}</li>)}</ul>}
              </div>
            )}
          </div>
        </aside>
      </main>

      {toast && <div className={`toast ${toast.kind}`}>{toast.text}</div>}

      {showHelp && (
        <div className="modal" onClick={() => setShowHelp(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <h2>How to use Deadlock Lab</h2>
            <ol>
              <li><b>Build</b> a graph with the toolbar: <kbd>P</kbd> places processes, <kbd>R</kbd> places resources (set instances in the Build tab), <kbd>E</kbd> draws edges — process→resource is a <i>request</i>, resource→process is an <i>assignment</i>. <kbd>V</kbd> moves nodes, <kbd>D</kbd> deletes.</li>
              <li><b>Simulate</b> requests and releases as the OS would. In <i>Detection</i> mode requests are granted when instances are free; in <i>Avoidance</i> mode Banker&apos;s algorithm only grants safe requests.</li>
              <li><b>Analyze</b> runs the detection algorithm, cycle analysis and Banker&apos;s safety algorithm, with step-by-step traces. When a deadlock exists, ranked recovery actions can be applied with one click.</li>
              <li><b>Matrices</b> shows Available, Allocation, Request, Max and Need. Set a process&apos;s maximum claim in the Build tab after selecting it.</li>
            </ol>
            <p className="muted small">Shortcuts: Ctrl+Z undo · Esc cancel · Delete removes the selection. Your work is saved in this browser automatically.</p>
            <p className="muted small">Created by <b>Muzammil Mehdi</b>, <b>Murtaza</b> and <b>Muhammad Taha</b> · Operating Systems course project, BS Computer Science, BUITEMS Quetta.</p>
            <button className="primary" onClick={() => setShowHelp(false)}>Got it</button>
          </div>
        </div>
      )}
    </div>
  );
}

function Trace({ rows, label, state, onFocus }: { rows: D.TraceRow[]; label: string; state: D.SystemState; onFocus: (p: string | null) => void }) {
  if (!rows.length) return null;
  return (
    <details className="trace">
      <summary>Step-by-step trace ({rows.length} checks)</summary>
      <table>
        <thead><tr><th>#</th><th>Process</th><th>Work</th><th>{label}</th><th>{label} ≤ Work?</th><th>Work after</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.step} className={r.ok ? "ok" : "no"} onMouseEnter={() => onFocus(r.pid)} onMouseLeave={() => onFocus(null)}>
              <td>{r.step}</td><td>{D.procName(state, r.pid)}</td><td>{D.fmtVec(state, r.work)}</td><td>{D.fmtVec(state, r.demand)}</td>
              <td>{r.ok ? "yes → finish" : "no"}</td><td>{r.workAfter ? D.fmtVec(state, r.workAfter) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

function Matrices({ state, need }: { state: D.SystemState; need: D.Matrix }) {
  const R = state.resources;
  const procs = D.activeProcesses(state);
  const av = D.available(state);
  const table = (title: string, get: (pid: string, rid: string) => number | string, note?: string) => (
    <div className="card">
      <h3>{title}</h3>
      {note && <p className="muted small">{note}</p>}
      <table className="matrix">
        <thead><tr><th></th>{R.map((r) => <th key={r.id}>{r.name}</th>)}</tr></thead>
        <tbody>{procs.map((p) => <tr key={p.id}><th>{p.name}</th>{R.map((r) => <td key={r.id}>{get(p.id, r.id)}</td>)}</tr>)}</tbody>
      </table>
    </div>
  );
  return (
    <>
      <div className="card">
        <h3>Resources</h3>
        <table className="matrix">
          <thead><tr><th></th>{R.map((r) => <th key={r.id}>{r.name}</th>)}</tr></thead>
          <tbody>
            <tr><th>Total</th>{R.map((r) => <td key={r.id}>{r.instances}</td>)}</tr>
            <tr><th>Available</th>{R.map((r) => <td key={r.id} className="hl">{av[r.id]}</td>)}</tr>
          </tbody>
        </table>
      </div>
      {table("Allocation", (p, r) => D.cell(state.allocation, p, r), "Units each process currently holds (assignment edges).")}
      {table("Request", (p, r) => D.cell(state.request, p, r), "Outstanding requests (request edges) — used by the detection algorithm.")}
      {table("Max", (p, r) => state.processes.find((x) => x.id === p)!.max[r] ?? "–", "Maximum claim declared in advance — used by Banker's algorithm.")}
      {table("Need = Max − Allocation", (p, r) => need[p]?.[r] ?? 0)}
    </>
  );
}
