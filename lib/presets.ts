import {
  SystemState, emptyState, addProcess, addResource, drawAssignEdge, drawRequestEdge, setMax,
} from "./deadlock";

/** Tiny builder so presets read like the textbook figures they come from. */
class B {
  s: SystemState = emptyState();
  P(name: string, x: number, y: number) { this.s = addProcess(this.s, x, y, name).state; return this; }
  R(name: string, n: number, x: number, y: number) { this.s = addResource(this.s, n, x, y, name).state; return this; }
  private p(n: string) { return this.s.processes.find((x) => x.name === n)!.id; }
  private r(n: string) { return this.s.resources.find((x) => x.name === n)!.id; }
  hold(p: string, r: string, n = 1) {
    const res = drawAssignEdge(this.s, this.r(r), this.p(p), n);
    if (!res.ok) throw new Error(`preset: ${res.messages[0]}`);
    this.s = res.state; return this;
  }
  want(p: string, r: string, n = 1) {
    const res = drawRequestEdge(this.s, this.p(p), this.r(r), n);
    if (!res.ok) throw new Error(`preset: ${res.messages[0]}`);
    this.s = res.state; return this;
  }
  max(p: string, v: Record<string, number>) {
    for (const [r, n] of Object.entries(v)) this.s = setMax(this.s, this.p(p), this.r(r), n).state;
    return this;
  }
}

export interface Preset { id: string; name: string; description: string; build: () => SystemState }

export const PRESETS: Preset[] = [
  {
    id: "empty",
    name: "Empty canvas",
    description: "Start from scratch.",
    build: () => emptyState(),
  },
  {
    id: "two-proc",
    name: "Classic circular wait (2 processes)",
    description: "P1 holds R1 and wants R2; P2 holds R2 and wants R1. Single-instance resources, so the cycle is a deadlock.",
    build: () =>
      new B().P("P1", 300, 160).P("P2", 700, 160).R("R1", 1, 300, 430).R("R2", 1, 700, 430)
        .hold("P1", "R1").hold("P2", "R2").want("P1", "R2").want("P2", "R1").s,
  },
  {
    id: "philosophers",
    name: "Dining philosophers (5)",
    description: "Every philosopher picked up the left fork and waits for the right one. A 10-node cycle: all five are deadlocked.",
    build: () => {
      const b = new B();
      const cx = 500, cy = 300;
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (2 * Math.PI * i) / 5;
        b.P(`Phil${i}`, cx + 230 * Math.cos(a), cy + 230 * Math.sin(a));
      }
      for (let i = 0; i < 5; i++) {
        const a = -Math.PI / 2 + (2 * Math.PI * (i + 0.5)) / 5;
        b.R(`Fork${i}`, 1, cx + 150 * Math.cos(a), cy + 150 * Math.sin(a));
      }
      for (let i = 0; i < 5; i++) b.hold(`Phil${i}`, `Fork${i}`).want(`Phil${i}`, `Fork${(i + 4) % 5}`);
      return b.s;
    },
  },
  {
    id: "cycle-no-deadlock",
    name: "Cycle without deadlock (multi-instance)",
    description: "Silberschatz Fig. 8.6 style: a cycle P1→R1→P3→R2→P1 exists, but P2 and P4 can finish and release instances, so there is no deadlock.",
    build: () =>
      new B().P("P1", 200, 300).P("P2", 500, 110).P("P3", 800, 300).P("P4", 500, 500)
        .R("R1", 2, 500, 230).R("R2", 2, 500, 380)
        .hold("P2", "R1").hold("P3", "R1").hold("P1", "R2").hold("P4", "R2")
        .want("P1", "R1").want("P3", "R2").s,
  },
  {
    id: "multi-deadlock",
    name: "Multi-instance deadlock",
    description: "Same shape, but P2 also waits for R2, so nothing can be released and P1, P2, P3 are deadlocked.",
    build: () =>
      new B().P("P1", 200, 300).P("P2", 500, 110).P("P3", 800, 300)
        .R("R1", 2, 500, 230).R("R2", 2, 500, 400)
        .hold("P1", "R2").hold("P2", "R1").hold("P3", "R1").hold("P3", "R2")
        .want("P1", "R1").want("P2", "R2").want("P3", "R1").s,
  },
  {
    id: "bankers",
    name: "Banker's textbook example (safe)",
    description: "Silberschatz: A=10, B=5, C=7 instances; 5 processes with max claims. Safe sequence ⟨P1, P3, P4, P0, P2⟩. Try P1 requesting (1,0,2) or P0 requesting (0,2,0) in Avoidance mode.",
    build: () => {
      const b = new B();
      ["P0", "P1", "P2", "P3", "P4"].forEach((n, i) => b.P(n, 140 + i * 180, 140));
      b.R("A", 10, 280, 450).R("B", 5, 500, 450).R("C", 7, 720, 450);
      const alloc = [[0, 1, 0], [2, 0, 0], [3, 0, 2], [2, 1, 1], [0, 0, 2]];
      const max = [[7, 5, 3], [3, 2, 2], [9, 0, 2], [2, 2, 2], [4, 3, 3]];
      ["P0", "P1", "P2", "P3", "P4"].forEach((p, i) => {
        ["A", "B", "C"].forEach((r, j) => { if (alloc[i][j]) b.hold(p, r, alloc[i][j]); });
        b.max(p, { A: max[i][0], B: max[i][1], C: max[i][2] });
      });
      return b.s;
    },
  },
  {
    id: "detection-textbook",
    name: "Detection textbook example (deadlocked)",
    description: "Silberschatz §8.7.2: A=7, B=2, C=6. After P2 requests one more C, P1–P4 are deadlocked; only P0 can finish.",
    build: () => {
      const b = new B();
      ["P0", "P1", "P2", "P3", "P4"].forEach((n, i) => b.P(n, 140 + i * 180, 140));
      b.R("A", 7, 280, 450).R("B", 2, 500, 450).R("C", 6, 720, 450);
      const alloc = [[0, 1, 0], [2, 0, 0], [3, 0, 3], [2, 1, 1], [0, 0, 2]];
      const req = [[0, 0, 0], [2, 0, 2], [0, 0, 1], [1, 0, 0], [0, 0, 2]];
      ["P0", "P1", "P2", "P3", "P4"].forEach((p, i) => {
        ["A", "B", "C"].forEach((r, j) => { if (alloc[i][j]) b.hold(p, r, alloc[i][j]); });
      });
      ["P0", "P1", "P2", "P3", "P4"].forEach((p, i) => {
        ["A", "B", "C"].forEach((r, j) => { if (req[i][j]) b.want(p, r, req[i][j]); });
      });
      return b.s;
    },
  },
  {
    id: "chain",
    name: "Waiting chain, no cycle",
    description: "P1 waits on P2, which waits on P3, which can run. Processes are blocked but there is no deadlock.",
    build: () =>
      new B().P("P1", 180, 170).P("P2", 500, 170).P("P3", 820, 170)
        .R("R1", 1, 340, 430).R("R2", 1, 660, 430)
        .hold("P2", "R1").hold("P3", "R2").want("P1", "R1").want("P2", "R2").s,
  },
];
