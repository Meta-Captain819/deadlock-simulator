"use client";
import { useRef } from "react";
import {
  SystemState, DetectionResult, CycleResult, cell, available, edgeKey, isBlocked,
} from "@/lib/deadlock";

export type Tool = "select" | "process" | "resource" | "edge" | "delete";
export type Selection =
  | { type: "process" | "resource"; id: string }
  | { type: "edge"; kind: "request" | "assign"; pid: string; rid: string }
  | null;

interface Props {
  state: SystemState;
  det: DetectionResult;
  cyc: CycleResult;
  tool: Tool;
  selection: Selection;
  pendingFrom: { type: "process" | "resource"; id: string } | null;
  /** pid -> 1-based position in an animated finish sequence */
  finished: Record<string, number>;
  focusPid: string | null;
  onBackground: (x: number, y: number) => void;
  onNode: (type: "process" | "resource", id: string) => void;
  onEdge: (kind: "request" | "assign", pid: string, rid: string) => void;
  onMove: (id: string, x: number, y: number) => void;
}

const PR = 30;
export const resSize = (n: number) => ({ w: Math.max(84, Math.min(n, 8) * 18 + 30), h: 58 });

function circleExit(cx: number, cy: number, tx: number, ty: number, r: number) {
  const dx = tx - cx, dy = ty - cy, d = Math.hypot(dx, dy) || 1;
  return { x: cx + (dx / d) * r, y: cy + (dy / d) * r };
}
function rectExit(cx: number, cy: number, tx: number, ty: number, w: number, h: number) {
  const dx = tx - cx, dy = ty - cy;
  const t = Math.min((w / 2) / Math.abs(dx || 1e-9), (h / 2) / Math.abs(dy || 1e-9));
  return { x: cx + dx * t, y: cy + dy * t };
}

export default function Graph(p: Props) {
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; dx: number; dy: number; moved: boolean } | null>(null);
  const s = p.state;
  const av = available(s);
  const dead = new Set(p.det.deadlocked);
  const blocked = new Set(p.det.blocked);
  const cycleEdges = new Set(p.cyc.cycleEdges);
  const hasDeadlock = dead.size > 0;

  const toSvg = (e: React.PointerEvent | React.MouseEvent) => {
    const el = svg.current!;
    const pt = el.createSVGPoint();
    pt.x = e.clientX; pt.y = e.clientY;
    const m = el.getScreenCTM();
    const r = m ? pt.matrixTransform(m.inverse()) : pt;
    return { x: r.x, y: r.y };
  };

  const startDrag = (e: React.PointerEvent, id: string, x: number, y: number) => {
    if (p.tool !== "select") return;
    const pt = toSvg(e);
    drag.current = { id, dx: pt.x - x, dy: pt.y - y, moved: false };
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!drag.current) return;
    const pt = toSvg(e);
    drag.current.moved = true;
    p.onMove(drag.current.id, Math.max(40, Math.min(960, pt.x - drag.current.dx)), Math.max(40, Math.min(580, pt.y - drag.current.dy)));
  };
  const endDrag = () => { setTimeout(() => (drag.current = null), 0); };

  const isSel = (type: string, id: string) => p.selection && p.selection.type === type && "id" in p.selection && p.selection.id === id;

  // ---- edges
  const edges: React.ReactNode[] = [];
  for (const proc of s.processes) {
    for (const r of s.resources) {
      const req = cell(s.request, proc.id, r.id);
      const al = cell(s.allocation, proc.id, r.id);
      if (!req && !al) continue;
      const { w, h } = resSize(r.instances);
      const both = req > 0 && al > 0;
      const dx = r.x - proc.x, dy = r.y - proc.y, d = Math.hypot(dx, dy) || 1;
      const nx = -dy / d, ny = dx / d; // perpendicular for parallel edges
      const draw = (kind: "request" | "assign", n: number, off: number) => {
        const ox = nx * off, oy = ny * off;
        const pEdge = circleExit(proc.x + ox, proc.y + oy, r.x + ox, r.y + oy, PR + 2);
        const rEdge = rectExit(r.x + ox, r.y + oy, proc.x + ox, proc.y + oy, w + 4, h + 4);
        const [a, b] = kind === "request" ? [pEdge, rEdge] : [rEdge, pEdge];
        const key = kind === "request" ? edgeKey("P:" + proc.id, "R:" + r.id) : edgeKey("R:" + r.id, "P:" + proc.id);
        const onCycle = cycleEdges.has(key) && proc.status === "active";
        const sel = p.selection?.type === "edge" && p.selection.kind === kind && p.selection.pid === proc.id && p.selection.rid === r.id;
        const cls = ["edge", kind, onCycle ? (hasDeadlock ? "cycle-dead" : "cycle-live") : "", sel ? "selected" : ""].join(" ");
        const t = both ? 0.64 : 0.5; // separate badges of parallel edges
        const mx = a.x + (b.x - a.x) * t, my = a.y + (b.y - a.y) * t;
        edges.push(
          <g key={key} className={cls} onClick={(e) => { e.stopPropagation(); p.onEdge(kind, proc.id, r.id); }}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="edge-hit" />
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="edge-line"
              markerEnd={`url(#arrow-${onCycle ? (hasDeadlock ? "dead" : "live") : kind})`} />
            {n > 1 && (
              <g transform={`translate(${mx},${my})`}>
                <rect x={-13} y={-10} width={26} height={20} rx={10} className="edge-badge" />
                <text textAnchor="middle" dy={4} className="edge-badge-text">×{n}</text>
              </g>
            )}
          </g>,
        );
      };
      if (req) draw("request", req, both ? 7 : 0);
      if (al) draw("assign", al, both ? -7 : 0);
    }
  }

  return (
    <svg
      ref={svg}
      className={`graph tool-${p.tool}`}
      viewBox="0 0 1000 620"
      preserveAspectRatio="xMidYMid meet"
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onClick={(e) => { if (e.target === svg.current || (e.target as Element).classList.contains("bg")) { const pt = toSvg(e); p.onBackground(pt.x, pt.y); } }}
    >
      <defs>
        {[["request", "var(--req)"], ["assign", "var(--asg)"], ["dead", "var(--dead)"], ["live", "var(--warn)"]].map(([id, c]) => (
          <marker key={id} id={`arrow-${id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill={c} />
          </marker>
        ))}
        <pattern id="grid" width="40" height="40" patternUnits="userSpaceOnUse">
          <path d="M40 0 L0 0 0 40" fill="none" className="grid-line" />
        </pattern>
      </defs>
      <rect className="bg" x={0} y={0} width={1000} height={620} fill="url(#grid)" />
      {s.processes.length + s.resources.length === 0 && (
        <text x={500} y={300} textAnchor="middle" className="empty-hint">
          Pick “+ Process” or “+ Resource” in the toolbar and click here, or load a preset scenario
        </text>
      )}
      {edges}

      {s.resources.map((r) => {
        const { w, h } = resSize(r.instances);
        const used = r.instances - av[r.id];
        const pend = p.pendingFrom?.id === r.id;
        return (
          <g key={r.id} transform={`translate(${r.x},${r.y})`}
            className={`node resource ${isSel("resource", r.id) ? "selected" : ""} ${pend ? "pending" : ""}`}
            onPointerDown={(e) => startDrag(e, r.id, r.x, r.y)}
            onClick={(e) => { e.stopPropagation(); if (!drag.current?.moved) p.onNode("resource", r.id); }}>
            <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={8} className="res-box" />
            <text y={-h / 2 + 17} textAnchor="middle" className="res-label">{r.name}</text>
            {r.instances <= 8 ? (
              Array.from({ length: r.instances }).map((_, i) => (
                <circle key={i} cx={-((r.instances - 1) * 18) / 2 + i * 18} cy={9} r={6} className={i < used ? "dot used" : "dot free"} />
              ))
            ) : (
              <text y={14} textAnchor="middle" className="res-count">{used}/{r.instances} used</text>
            )}
          </g>
        );
      })}

      {s.processes.map((proc) => {
        const st = proc.status !== "active" ? proc.status : dead.has(proc.id) ? "deadlocked" : blocked.has(proc.id) ? "blocked" : isBlocked(s, proc.id) ? "waiting" : "running";
        const order = p.finished[proc.id];
        const pend = p.pendingFrom?.id === proc.id;
        return (
          <g key={proc.id} transform={`translate(${proc.x},${proc.y})`}
            className={`node process st-${st} ${order ? "done" : ""} ${isSel("process", proc.id) ? "selected" : ""} ${pend ? "pending" : ""} ${p.focusPid === proc.id ? "focus" : ""}`}
            onPointerDown={(e) => startDrag(e, proc.id, proc.x, proc.y)}
            onClick={(e) => { e.stopPropagation(); if (!drag.current?.moved) p.onNode("process", proc.id); }}>
            <circle r={PR} className="proc-circle" />
            <text textAnchor="middle" dy={5} className="proc-label">{proc.name}</text>
            {order && (
              <g transform={`translate(${PR - 4},${-PR + 4})`}>
                <circle r={11} className="order-badge" />
                <text textAnchor="middle" dy={4} className="order-text">{order}</text>
              </g>
            )}
            {proc.status !== "active" && <text y={PR + 16} textAnchor="middle" className="proc-sub">{proc.status}</text>}
          </g>
        );
      })}
    </svg>
  );
}
