# Main Task — Technical Decisions (v1.3)

## [LOCKED] Cross-App Communication
- **Question**: How should state mutations propagate to downstream apps and external channels?
- **Impact**: Determines coupling, retry safety, and duplicate-delivery risk across apps.
- **Decision**: **Transactional Outbox + Event** — Write state & event atomically; async worker guarantees at-least-once delivery.

## [OPEN] Idempotency & Concurrency
- **Question**: How are duplicate requests or retried webhooks deduplicated?
- **Impact**: Prevents double-writes and out-of-order overwrites under retries.
- **Decision**: **Idempotency Key + Version Check** — Unique (tenant, source, event_id) dedup table + optimistic version guard.

## [LOCKED] Code Framework & Write Policy
- **Question**: Which architectural boundary governs AI edits during Production?
- **Impact**: Protects shared contracts and core runtime files from unintended refactors.
- **Decision**: **Domain-First Layered Modules** — Isolate UI, orchestration, pure domain logic, and I/O adapters behind typed contracts.
