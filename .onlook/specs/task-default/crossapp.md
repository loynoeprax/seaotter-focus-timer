# Main Task — Cross-App Choreography (v1.3)

```mermaid
flowchart LR
  xa-1["APP / CLIENT: Web / Mobile App<br/>client UI + local state"]
  xa-2["API / BFF: API / BFF Gateway<br/>auth + idempotency key"]
  xa-3["CORE DOMAIN: Core Domain Service<br/>transaction + outbox"]
  xa-4["ASYNC WORKER: Outbox Worker<br/>retry + DLQ replay"]
  xa-5["EXTERNAL APP: External App / Channel<br/>webhook / ERP sync"]
  xa-1 -->|"HTTP · command"| xa-2
  xa-2 -->|"RPC · apply"| xa-3
  xa-3 -->|"Event · outbox.emit"| xa-4
  xa-4 -->|"Webhook · notify"| xa-5
```

