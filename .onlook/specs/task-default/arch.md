# Main Task — Architecture (v1.3)

```mermaid
flowchart LR
  ar-1["Client View & Orchestrator<br/>index.html + UI adapter"]
  ar-2["Local Runtime<br/>server.mjs"]
  ar-3["Diff Guard Sandbox<br/>src/__studio_preview__/"]
  ar-4["Pure Timer Domain<br/>src/domain/timer.mjs"]
  ar-5["Node Unit Test Suite<br/>test/timer.test.mjs (node --test)"]
  ar-1 -->|"assets"| ar-2
  ar-2 -->|"watch"| ar-3
  ar-1 -->|"imports"| ar-4
  ar-5 -->|"tests"| ar-4
```

## Boundaries & Decisions
- **Ownership**: Isolate pure timer state machine, preset table, and MM:SS formatter in ES domain modules (src/domain/timer.mjs) imported by both index.html and Node unit tests (test/timer.test.mjs), with zero external runtime dependencies.
- [LOCKED] **Boundary**: Do not add mutating routes to server.mjs unless multi-tab persistence is approved.
- **Guard**: Apply idempotent transition and completion guards so rapid repeated clicks or duplicate zero-ticks emit only one telemetry event and increment completed_sessions once per focus cycle.
