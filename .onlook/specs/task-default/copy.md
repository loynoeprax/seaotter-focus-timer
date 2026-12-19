# Main Task — Copy & Terms (v1.3)

- **Action**: Start / Pause / Reset · 25m Focus · 5m Short Break · 15m Long Break
- **Confirmed**: Focus session completed — session count updated
- **Fallback**: Invalid timer preset — reverted to 25m Focus (25:00)

### State & Copy Matrix

| State | Trigger | Primary Copy | Fallback |
| --- | --- | --- | --- |
| Default | Initial load | Ready for input | Show neutral skeleton |
| Running | Start or Resume pressed | Focus countdown running (MM:SS) | Hold last valid MM:SS tick |
| Paused | Pause pressed | Countdown paused — resume anytime | Keep remaining seconds intact |
| Completed | Countdown reaches 00:00 | Focus session completed — session count updated | Prevent duplicate increment; offer break preset |
| Preset Switch | 25m / 5m / 15m preset selected | Preset active — ready to start | Revert to 25m Focus (25:00) on invalid preset |
