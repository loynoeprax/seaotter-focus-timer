# Main Task — Data Model (v1.3)

```mermaid
erDiagram
  SessionState {
    string id PK
    int____0 heartbeats
    int____0 resets_count
    ISO_8601_ last_reset_at
    _focus_25m___short_break_5m___long_break_15m_ preset
    _idle___running___paused___completed_ status
    int____0 remaining_sec
    int____0 completed_sessions
  }
  TelemetryEvent {
    string event_id PK
    string session_id FK
    _start___pause___reset___preset_change___complete_ event_type
    int prev_value
  }
  SessionState ||--o{ TelemetryEvent : "1 : N"
```

## Invariants & Rules
- [LOCKED] **Invariant**: Identifiers remain immutable once persisted and are never reused after removal.
- **Retention**: Bound transient client TelemetryEvent ring buffers cleanly and store countdown durations in integer seconds to avoid drift and unbounded memory growth.
