# Main Task — Brief (v1.3)

> [LOCKED] Align product logic, copy, architecture boundaries, and data invariants for "Main Task" before moving to the Design canvas.

## Flow
```mermaid
flowchart LR
  bf-1["Select Preset or Control<br/>25m·5m·15m / start·pause·reset"]
  bf-2["Validate Transition<br/>pure domain guard"]
  bf-3["Apply Mutation<br/>state update"]
  bf-4["Render & Emit Feedback<br/>MM:SS + session count + copy"]
  bf-1 -->|"trigger"| bf-2
  bf-2 -->|"valid"| bf-3
  bf-3 -->|"done"| bf-4
```

## Logic
- Execute timer controls (Start, Pause, Reset) and preset switches (25m Focus, 5m Short Break, 15m Long Break) immediately with a live MM:SS countdown, session counter, and clear inline feedback without blocking modal dialogs.
- [LOCKED] Preserve existing application state, routes, and unrelated components outside the task scope.
- Surface deterministic idle, running, paused, completed, and invalid-preset states without silent failures, verified by Node unit tests (node --test).

### Product Narrative & Edge Cases

This task delivers a minimalist Pomodoro **Focus Timer** under **Main Task** with clear scope boundaries before Design canvas work begins. All primary controls execute immediately with inline status feedback and zero blocking modal dialogs.

Supported presets are **25m Focus** (`1500s`), **5m Short Break** (`300s`), and **15m Long Break** (`900s`), rendered through a live `MM:SS` countdown display (`tabular-nums`) and a monotonic **Focus Session Counter** that increments exactly once when a `25m Focus` interval completes at `00:00`.

Following the locked **Domain-First Layered Modules** decision, pure countdown state transitions, preset validation, `MM:SS` formatting, and session counting live in a zero-dependency ES module (`src/domain/timer.mjs`) shared between the browser UI and native **Node unit tests** (`node --test`), while `server.mjs` remains strictly read-only.

> **Scope & Verification Guardrails**: Presets (`25m Focus`, `5m Short Break`, `15m Long Break`), live `MM:SS` countdown, and the session counter are governed by pure domain logic verified via `node --test`, while preserving `server.mjs` as a read-only static host and keeping all locked invariants intact.
