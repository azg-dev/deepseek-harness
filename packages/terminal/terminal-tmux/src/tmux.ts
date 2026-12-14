/**
 * tmux CLI wrapper plus pure parsing and classification helpers. Everything
 * testable without a live tmux server lives here.
 */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)

/** Run one tmux CLI invocation; resolves trimmed stdout, rejects on non-zero exit. */
export type TmuxRun = (args: string[]) => Promise<string>

/**
 * Build a tmux runner over the CLI.
 * @param tmuxPath - tmux executable.
 * @param maxBuffer - capture cap; the pane scrollback can be large.
 * @returns the runner.
 */
export function cliTmux(tmuxPath: string, maxBuffer = 32 * 1024 * 1024): TmuxRun {
  return async (args) => {
    const { stdout } = await execFileAsync(tmuxPath, args, { maxBuffer })
    return stdout
  }
}

/**
 * tmux session names must not contain `.` or `:` (target separators); the
 * registry session id can carry anything, so it is reduced to a safe alphabet.
 * @param prefix - configured session prefix.
 * @param id - registry-minted session id.
 * @returns tmux-safe session name.
 */
export function sanitizeSessionName(prefix: string, id: string): string {
  const clean = id.replace(/[^a-zA-Z0-9_-]/g, '-')
  return `${prefix}-${clean}`
}

/** Controlled printable prompt installed in the pane shell. Keep in sync with `dsh-terminal-bash`'s CONTROLLED_PROMPT. */
export const CONTROLLED_PROMPT = 'dsh> '

/** Point-in-time pane state parsed from one display-message probe. */
export interface PaneState {
  /** Foreground program name (`#{pane_current_command}`). */
  currentCommand: string
  /** Pane process exited (`#{pane_dead}`); valid only with remain-on-exit. */
  dead: boolean
  /** Exit status of the dead pane (`#{pane_dead_status}`), when meaningful. */
  deadStatus: number | null
  /** Cursor column. */
  cursorX: number
  /** Cursor row. */
  cursorY: number
  /** Pane top-level process id. */
  pid: number
}

/** display-message format {@link parsePaneState} consumes. */
export const PANE_STATE_FORMAT =
  '#{pane_current_command}\t#{pane_dead}\t#{pane_dead_status}\t#{cursor_x}\t#{cursor_y}\t#{pane_pid}'

/**
 * Parse one `display-message -p` probe.
 * @param output - raw probe output.
 * @returns the pane state.
 */
export function parsePaneState(output: string): PaneState {
  const fields = output.trimEnd().split('\t')
  const dead = fields[1] === '1'
  const deadStatus = Number.parseInt(fields[2] ?? '', 10)
  return {
    currentCommand: fields[0] ?? '',
    dead,
    deadStatus: dead && Number.isSafeInteger(deadStatus) ? deadStatus : null,
    cursorX: Number.parseInt(fields[3] ?? '0', 10) || 0,
    cursorY: Number.parseInt(fields[4] ?? '0', 10) || 0,
    pid: Number.parseInt(fields[5] ?? '0', 10) || 0,
  }
}

/** Why a pane looks ready (or not) at one instant. */
export type PaneReadiness = 'shell_prompt' | 'interactive_waiting' | 'busy' | 'dead'

/** Classification input: one capture, one pane probe, and the silence budget. */
export interface ClassifyInput {
  /** Pane state from {@link parsePaneState}. */
  state: PaneState
  /** Current normalized capture (trailing blank lines and trailing spaces removed). */
  capture: string
  /** Top-level shell program name (e.g. `bash`). */
  shellName: string
  /** Controlled prompt string installed in the shell. */
  controlledPrompt: string
  /** Milliseconds since the capture last changed. */
  idleForMs: number
  /** Silence required once the controlled prompt is showing. */
  promptSilenceMs: number
  /** Silence required while a non-shell program holds the foreground. */
  interactiveSilenceMs: number
}

/**
 * Normalize one capture for diffing and prompt detection: tmux pads the pane
 * with blank rows below the cursor and (with -J) keeps trailing spaces, both
 * of which would defeat prefix diffing.
 * @param capture - raw `capture-pane -p -J` text.
 * @returns normalized text.
 */
export function normalizeCapture(capture: string): string {
  const lines = capture.split('\n').map(line => line.trimEnd())
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  return lines.join('\n')
}

/**
 * Last non-blank line of a normalized capture, when one exists.
 * @param capture - normalized capture.
 * @returns the last content line.
 */
export function lastContentLine(capture: string): string | undefined {
  const lines = capture.split('\n')
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]
    if (line !== undefined && line.length > 0) return line
  }
  return undefined
}

/**
 * Classify one pane instant.
 * - `dead`: the pane process exited (remain-on-exit holds the pane).
 * - `shell_prompt`: the top-level shell shows the controlled prompt and has
 *   been quiet for `promptSilenceMs` - the next send starts a fresh command.
 * - `interactive_waiting`: a non-shell program holds the foreground and has
 *   been quiet for `interactiveSilenceMs` - it is almost certainly sitting at
 *   a prompt of its own (REPL, debugger, ssh, pager), so the next send
 *   continues a dialogue.
 * - `busy`: anything else.
 * @param input - classification input.
 * @returns the readiness class.
 */
export function classifyPane(input: ClassifyInput): PaneReadiness {
  if (input.state.dead) return 'dead'
  const prompt = input.controlledPrompt.trimEnd()
  const atPrompt = input.state.currentCommand === input.shellName
    && lastContentLine(input.capture) === prompt
  if (atPrompt && input.idleForMs >= input.promptSilenceMs) return 'shell_prompt'
  if (input.state.currentCommand !== input.shellName && input.idleForMs >= input.interactiveSilenceMs) {
    return 'interactive_waiting'
  }
  return 'busy'
}

/** Outcome of diffing two consecutive normalized captures. */
export interface CaptureDiff {
  /** Output produced since the previous capture. */
  delta: string
  /** True when the previous capture was not a prefix, so history may be missing. */
  truncated: boolean
}

/**
 * Diff two consecutive normalized captures. The common case is a pure append;
 * scrollback eviction or full-screen redraws fall back to a line-aligned
 * overlap search and flag the result as truncated.
 * @param previous - prior normalized capture.
 * @param next - current normalized capture.
 * @returns the new output plus a truncation flag.
 */
export function diffCapture(previous: string, next: string): CaptureDiff {
  if (previous.length === 0) return { delta: next, truncated: false }
  if (next === previous) return { delta: '', truncated: false }
  if (next.startsWith(previous)) {
    return { delta: next.slice(previous.length), truncated: false }
  }
  const prevLines = previous.split('\n')
  const maxOverlap = Math.min(prevLines.length - 1, 2_000)
  for (let k = maxOverlap; k >= 1; k -= 1) {
    const suffix = prevLines.slice(-k).join('\n')
    if (next.startsWith(suffix)) {
      return { delta: next.slice(suffix.length), truncated: true }
    }
  }
  return { delta: next, truncated: true }
}

/** Keep the UTF-8 tail of a growing text within a byte cap. */
export function utf8Tail(text: string, maxBytes: number): { text: string; truncated: boolean } {
  if (Buffer.byteLength(text) <= maxBytes) return { text, truncated: false }
  const chars = Array.from(text)
  let bytes = 0
  let start = chars.length
  while (start > 0) {
    const next = Buffer.byteLength(chars[start - 1] as string)
    if (bytes + next > maxBytes) break
    bytes += next
    start -= 1
  }
  return { text: chars.slice(start).join(''), truncated: true }
}
