---
description: "tmux-backed persistent terminal backend with interactive-program waiting detection, for deployments that want REPL/shell dialogue support on self-hosted POSIX boxes."
kind: "package-reference"
---

# @deepseek-ai/dsh-terminal-tmux

## Summary

A `ctx.terminals` backend whose sessions are real tmux sessions. It exists for interactive work the one-shot `bash` tool and the prompt-marker PTY backend struggle with: a REPL, debugger, ssh session, or pager holding the foreground and waiting at its own prompt. Every send reports the pane's foreground program, and when a non-shell program has gone quiet at a prompt the settled result carries `foreground.awaitingInput`, which the terminal tools render as an explicit "this program is waiting for input; continue the dialogue" signal for the model. Sessions survive a harness restart on the tmux server (reattach/resume of registry state is deferred) and a human can `tmux attach` to watch or take over.

Ported from Decepticon's persistent-tmux interactive tool pattern (see `docs/decepticon-port.md`).

## Use this package

Requires tmux 3.2+ on PATH (per-session environment uses `new-session -e`) and a POSIX host; no Windows support. Load alongside the terminal registry and the model-facing terminal tools:

```yaml
- name: '@deepseek-ai/dsh-terminal'
- name: '@deepseek-ai/dsh-terminal-tmux'
- name: '@deepseek-ai/dsh-tool-terminal'
```

Then `terminal_open` accepts `type: "tmux"`.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `backendType` | `tmux` | Registered backend type |
| `tmuxPath` | `tmux` | tmux executable |
| `sessionPrefix` | `dsh` | Session-name prefix (registry id is sanitized and appended) |
| `shellPath` / `shellArgs` | `/bin/bash`, `--noprofile --norc -i` | Pane shell |
| `rows` / `cols` | `40` / `160` | Pane size |
| `historyLimit` | `10000` | tmux scrollback lines |
| `maxReadBytes` | `262144` | Cap on one read or settled viewport |
| `pollIntervalMs` | `100` | Readiness poll interval |
| `promptSilenceMs` | `300` | Quiet time once the controlled prompt shows before `stdin_read` |
| `interactiveSilenceMs` | `2000` | Quiet time with a non-shell foreground before the interactive-waiting signal |
| `idleSilenceMs` | `3000` | Quiet time yielding `inferred_idle` |
| `timeoutMs` | `30000` | Absolute bound per send and for startup |

### Readiness model

One send settles as:

- `stdin_read` with `foreground.awaitingInput: false` when the top-level shell shows the controlled `dsh> ` prompt;
- `stdin_read` with `foreground.awaitingInput: true` when a non-shell program (python, gdb, ssh, less, ...) holds the pane and has been quiet for `interactiveSilenceMs` — the Decepticon case: the program is interactive and waiting;
- `inferred_idle` on quiet that matches neither;
- `session_exit` when the pane process exits (`remain-on-exit` preserves the exit status);
- `timeout` at the absolute bound.

Unlike `dsh-terminal-bash`, readiness is probed through `capture-pane` + `display-message` instead of an OSC prompt-marker protocol, and output deltas are line-aligned capture diffs.

## Known limitations

- **No sandbox confinement.** Panes run the configured shell directly; `dsh-terminal-bash` remains the choice when commands need `ctx.sandbox` mediation.
- **Full-screen programs** (vim, htop) redraw arbitrarily; capture diffs then flag truncation and return the visible capture.
- **Best-effort interactive detection.** "Waiting" is inferred from foreground command + silence; a program busy computing in silence for longer than `interactiveSilenceMs` reads as waiting.
- **No cross-restart reattach.** tmux sessions outlive the harness, but the registry does not re-adopt them yet.
- `read` pages the last polled capture, not a live probe.
