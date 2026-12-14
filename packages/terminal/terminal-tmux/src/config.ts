/** Validated configuration for the tmux terminal backend. */

import z from '@deepseek-ai/schemastery'

/** Public plugin configuration. */
export interface Config {
  /** Backend registry type (default: `tmux`). */
  backendType?: string
  /** tmux executable (default: `tmux` on PATH); tmux 3.2+ is required for per-session environment. */
  tmuxPath?: string
  /** Session-name prefix; the registry session id is sanitized and appended (default: `dsh`). */
  sessionPrefix?: string
  /** Interactive shell executable (default: `/bin/bash`). */
  shellPath?: string
  /** Shell arguments (default: `--noprofile --norc -i`). */
  shellArgs?: string[]
  /** Terminal rows. */
  rows?: number
  /** Terminal columns. */
  cols?: number
  /** tmux pane scrollback (history-limit lines). */
  historyLimit?: number
  /** Maximum bytes returned by one read or settled viewport. */
  maxReadBytes?: number
  /** Readiness polling interval. */
  pollIntervalMs?: number
  /** Silence after the controlled prompt appears before `stdin_read` settles. */
  promptSilenceMs?: number
  /**
   * Silence while a non-shell foreground program holds the pane before the send
   * settles as `stdin_read` with `foreground.awaitingInput` - the "interactive
   * program is waiting for input" signal.
   */
  interactiveSilenceMs?: number
  /** Silence duration that yields `inferred_idle` when neither prompt nor interactive detection matches. */
  idleSilenceMs?: number
  /** Absolute bound for one send and for startup readiness. */
  timeoutMs?: number
}

/** Configuration after Schemastery defaults and shell resolution. */
export type ResolvedConfig = Omit<Required<Config>, 'shellPath' | 'shellArgs'> & {
  shellPath: string
  shellArgs: string[]
}

/** Bash default executable. */
export const DEFAULT_SHELL = '/bin/bash'
/** Bash default arguments (interactive, profile-free). */
export const DEFAULT_SHELL_ARGS = ['--noprofile', '--norc', '-i']

/**
 * Resolve the effective shell specification: an unset or empty
 * `shellPath`/`shellArgs` selects the defaults, a non-empty value always wins.
 * @param config - Schemastery-resolved plugin configuration.
 * @returns the fully resolved configuration.
 */
export function resolveConfig(config: Config): ResolvedConfig {
  return {
    ...(config as Required<Config>),
    shellPath: config.shellPath !== undefined && config.shellPath.length > 0 ? config.shellPath : DEFAULT_SHELL,
    shellArgs: config.shellArgs !== undefined && config.shellArgs.length > 0 ? config.shellArgs : DEFAULT_SHELL_ARGS,
  }
}

/** Schemastery config exposed by the plugin. */
export const Config: z<Config> = z.object({
  backendType: z.string().default('tmux'),
  tmuxPath: z.string().default('tmux'),
  sessionPrefix: z.string().default('dsh'),
  shellPath: z.string().required(false),
  shellArgs: z.array(z.string()).required(false),
  rows: z.number().default(40),
  cols: z.number().default(160),
  historyLimit: z.number().default(10_000),
  maxReadBytes: z.number().default(256 * 1024),
  pollIntervalMs: z.number().default(100),
  promptSilenceMs: z.number().default(300),
  interactiveSilenceMs: z.number().default(2_000),
  idleSilenceMs: z.number().default(3_000),
  timeoutMs: z.number().default(30_000),
})

/**
 * Assert every effective numeric config field is a positive safe integer and that
 * names are non-empty.
 * @param config - Schemastery-resolved plugin configuration.
 * @returns Narrows the input to the fully resolved configuration.
 */
export function validateConfig(config: Config): asserts config is ResolvedConfig {
  const resolved = config as ResolvedConfig
  if (resolved.backendType.length === 0) throw new Error('terminal-tmux: backendType must be non-empty')
  if (resolved.tmuxPath.length === 0) throw new Error('terminal-tmux: tmuxPath must be non-empty')
  if (resolved.sessionPrefix.length === 0) throw new Error('terminal-tmux: sessionPrefix must be non-empty')
  if (resolved.shellPath !== undefined && resolved.shellPath.length === 0) throw new Error('terminal-tmux: shellPath must be non-empty')
  for (const [name, value] of Object.entries(resolved)) {
    if (typeof value === 'number' && (!Number.isSafeInteger(value) || value <= 0)) {
      throw new Error(`terminal-tmux: ${name} must be a positive safe integer`)
    }
  }
}
