# Deadlock Lab — Resource-Allocation Graph Simulator

Operating Systems course project · BS Computer Science, BUITEMS Quetta

**Created by:** Muzammil Mehdi, Murtaza and Muhammad Taha

An interactive Next.js app to create processes and resources, draw resource-allocation graphs (RAGs),
simulate requests/releases, run deadlock detection and Banker's safety algorithms, and apply recovery actions.

## Run it

Requires Node.js 20.9 or newer.

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # runs the 24 test scenarios, writes tests/results.json
npm run build && npm start   # production build
```

## How to use

- **Toolbar** (left of the canvas): `P` place a process, `R` place a resource, `E` draw an edge
  (process → resource = request, resource → process = assignment), `V` move, `D` delete.
- **Build** tab: rename nodes, set resource instances, set each process's maximum claim (for Banker's).
- **Simulate** tab: issue requests/releases like an OS would. *Detection* mode grants whenever possible;
  *Avoidance* mode only grants requests the Banker's algorithm says are safe. Includes a Banker's "what-if" check.
- **Analyze** tab: deadlock detection, RAG cycle analysis, Banker's safety algorithm — each with a step-by-step
  trace and animation — plus ranked recovery suggestions you can apply with one click.
- **Matrices** tab: Available, Allocation, Request, Max, Need.
- Scenario menu: classic 2-process deadlock, dining philosophers, cycle-without-deadlock, multi-instance deadlock,
  Banker's textbook example, detection textbook example, waiting chain. Also Random, Undo (Ctrl+Z), Export/Import JSON.

## Project layout

| Path | Purpose |
|------|---------|
| `lib/deadlock.ts` | Model and all algorithms (pure functions) |
| `lib/presets.ts` | Built-in scenarios |
| `components/Graph.tsx` | SVG resource-allocation graph canvas |
| `app/page.tsx` | UI: status banner, tool palette, side-panel tabs |
| `tests/run-scenarios.ts` | Test scenarios used in the report |
