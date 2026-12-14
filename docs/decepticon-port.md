# Decepticon port: tmux interactive sessions + specialist handoffs

Fork note: this branch adds two packages, one additive types/render change, docs, and an example composition. Upstream commit: 841f76d (0.2.3-alpha.3). Reference implementation: [BitterSecurity/Decepticon](https://github.com/BitterSecurity/Decepticon) (Apache 2.0) - ideas ported, no code copied.

## What was ported and where

| Decepticon idea | dsh landing |
| --- | --- |
| Commands run in persistent tmux sessions | `packages/terminal/terminal-tmux` - a `ctx.terminals` backend (`type: "tmux"`) whose sessions are real tmux sessions |
| Detect a tool sitting at a prompt and tell the model "this one is interactive and waiting" | `TerminalSendResult.foreground` (additive, `packages/terminal/terminal/src/types.ts`) + the interactive signal line in `packages/experimental/tool-terminal/src/render.ts` |
| Orchestrator -> specialist subagents, fresh context, written handoff | `packages/subagent/tool-subagent-handoff` - the `delegate_handoff` tool: brief in (job + rules + prior handoffs), markdown handoff file out |

Not ported on purpose: Decepticon's attack tooling and target scope (dual-use, off-mission for a general coding harness), its Neo4j findings graph (heavier than the ontology skill on `build/ontology-skill`), and LangGraph orchestration (dsh's `ctx.subagents` already owns the lifecycle).

## What dsh already had

- `dsh-tool-bash-persistent`: one persistent shell per agent, but interactive stdin children block to timeout and reset the shell.
- `dsh-tool-terminal` (experimental): six PTY tools with `stdin_read`/`inferred_idle` wait reasons, but no model-facing distinction between "shell ready" and "REPL waiting", and no portable foreground-program report.
- `ctx.subagents` with fresh in-process children (`spawn`): the delegation seam the handoff tool rides on.

## Try it

Requires tmux 3.2+ (`apt install tmux`). From a source checkout:

```sh
pnpm dsh web --patch apps/cli/config/examples/tmux-handoffs.yml
```

Then ask the agent to open a `tmux` terminal and drive a `python` REPL or `ssh` session, and to run a two-stage job through `delegate_handoff` (e.g. `survey` then `recon`); handoffs land in `.dsh/handoffs/`.

The example composition is a cordis patch:

```yaml
- insert:
    - id: optional-terminal-registry
      name: '@deepseek-ai/dsh-terminal'
    - id: optional-terminal-tmux
      name: '@deepseek-ai/dsh-terminal-tmux'
    - id: optional-tool-terminal
      name: '@deepseek-ai/dsh-tool-terminal'
    - id: tool-subagent-handoff
      name: '@deepseek-ai/dsh-tool-subagent-handoff'
      config:
        provider: spawn
```

## Model experience

A `terminal_send` that settles while a non-shell program holds the pane ends with:

```
[wait: stdin_read]
[session: running]
[interactive: python is waiting for input; this session is mid-dialogue - reply with terminal_send on this session to continue it]
```

`delegate_handoff` specialists finish with a summary and `HANDOFF: .dsh/handoffs/<name>.md`.

## Verification status

- `tsc -b` on the touched packages: clean.
- Unit tests: `packages/terminal/terminal-tmux/tests/tmux.spec.ts`, `packages/subagent/tool-subagent-handoff/tests/brief.spec.ts` (vitest).
- Not run against a live dsh web session or a real tmux server in this workspace.

## Known gaps

- terminal-tmux runs unsandboxed (no `ctx.sandbox` mediation) and cannot re-adopt sessions after a harness restart yet; see the package README.
- New packages ship README.md only; the i18n README variants and generated catalog entries (config/tool catalogs) are not regenerated on this branch.
- Handoff enforcement is by brief contract, not runtime validation.
