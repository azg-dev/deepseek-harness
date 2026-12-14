---
description: "Model-facing specialist delegation with a written-handoff contract: one job, rules, prior handoffs in; a markdown handoff file out."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-subagent-handoff

## Summary

A delegation tool for orchestrator/specialist work over `ctx.subagents`. Each call sends a structured brief to a fresh-context child: one job, the rules it must hold, and the contents of handoff files earlier specialists wrote. The child is contract-bound to write its own markdown handoff (`Goal / Findings / Evidence / Open questions / Suggested next`) before finishing and to end with `HANDOFF: <path>`, so a chain of specialists passes notes forward without any of them holding the whole conversation. Ported from Decepticon's orchestrator pattern (see `docs/decepticon-port.md`).

Use plain `dsh-tool-subagent` for ad-hoc delegation; use this when the work is a pipeline whose stages should start clean and leave auditable notes on disk.

## Use this package

```yaml
- name: '@deepseek-ai/dsh-subagent'
- name: '@deepseek-ai/dsh-subagent-spawn-in-process'
- name: '@deepseek-ai/dsh-tool-subagent-handoff'
  config:
    provider: spawn
```

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `provider` | required | `ctx.subagents` provider; pick a fresh-context one (`spawn`), not `fork` — the brief is the whole task |
| `toolName` | `delegate_handoff` | Model-facing tool name |
| `handoffDir` | `.dsh/handoffs` | Handoff directory, resolved against the caller's working directory; created on first use |
| `maxHandoffBytes` | `65536` | Per-file cap when inlining a prior handoff |
| `maxDepth` | Host setting (`1`) | Delegation-depth cap |

### The call

`delegate_handoff({ name, description, job, rules?, handoffs? })`

- `name` is required (it doubles as the handoff filename, so it is restricted to `[a-z0-9-]`), and the runtime's uniqueness rule applies.
- `handoffs` are paths resolved against the caller's working directory; escaping it is rejected, and an unreadable file fails the call before anything starts.
- The return is the usual activation (`started subagent <name>`); the completion notice carries the specialist's summary and handoff path.

## Known limitations

- The handoff contract is enforced by the brief, not the runtime: a child that ignores it still finishes, just without a file. Check for `HANDOFF:` in the completion notice.
- Prior handoffs are inlined at call time; very large chains should summarize instead of appending every note.
