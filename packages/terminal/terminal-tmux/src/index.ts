/**
 * tmux-backed persistent terminal backend: owner-scoped tmux sessions with
 * interactive-program waiting detection. Sessions are real tmux sessions, so a
 * human can `tmux attach` to watch or take over, and they outlive the harness
 * process until closed or the tmux server exits.
 * @module @deepseek-ai/dsh-terminal-tmux
 */

import { basename } from 'node:path'
import type {} from '@deepseek-ai/dsh-working-directory'
import { Context } from '@deepseek-ai/cordis'
import { TerminalBackendCleanupError, TerminalError } from '@deepseek-ai/dsh-terminal'
import type { TerminalBackend, TerminalBackendSpawnSpec } from '@deepseek-ai/dsh-terminal'
import { type Config, type ResolvedConfig, resolveConfig, validateConfig } from './config.ts'
import { TmuxSession } from './session.ts'
import { cliTmux, CONTROLLED_PROMPT, sanitizeSessionName, type TmuxRun } from './tmux.ts'

export { Config } from './config.ts'
export type { Config as TerminalTmuxConfig } from './config.ts'

/** Cordis plugin name. */
export const name = 'terminal-tmux'
/** Required services: terminal registry and working directory. */
export const inject = ['terminals', 'workingDirectory']

/** Pane environment installed at session creation (tmux 3.2+ `new-session -e`). */
function paneEnvironment(spec: TerminalBackendSpawnSpec): string[] {
  return [
    'TERM=dumb',
    'PAGER=cat',
    'GIT_PAGER=cat',
    'DSH_SHELL=1',
    `DSH_SESSION_ID=${spec.owner.id}`,
    `DSH_PTY_SESSION_ID=${spec.sessionId}`,
    `PS1=${CONTROLLED_PROMPT}`,
    // Re-assert PS1 before every prompt so a command that overwrites it never
    // survives to the next prompt (mirrors dsh-terminal-bash, minus the OSC marker).
    `PROMPT_COMMAND=PS1='${CONTROLLED_PROMPT}'`,
    'BASH_SILENCE_DEPRECATION_WARNING=1',
  ]
}

/** Reject a failed startup only after its unpublished resources reach quiescence. */
async function rejectAfterStartupCleanup(error: unknown, cleanup: () => Promise<void>): Promise<never> {
  try {
    await cleanup()
  } catch (cleanupError: unknown) {
    throw new TerminalBackendCleanupError(error, cleanupError)
  }
  throw error
}

/** tmux backend registered under the configured type. */
export class TmuxTerminalBackend implements TerminalBackend {
  readonly type: string

  constructor(
    private readonly ctx: Context,
    private readonly config: ResolvedConfig,
    private readonly tmux: TmuxRun = cliTmux(config.tmuxPath),
  ) {
    this.type = config.backendType
  }

  async spawn(spec: TerminalBackendSpawnSpec): Promise<TmuxSession> {
    spec.signal?.throwIfAborted()
    const target = sanitizeSessionName(this.config.sessionPrefix, spec.sessionId)
    const cwd = spec.cwd ?? await this.ctx.workingDirectory.ensure(spec.owner, spec.signal)
    const shellName = basename(this.config.shellPath)
    spec.signal?.throwIfAborted()
    const args = [
      'new-session', '-d',
      '-s', target,
      '-x', String(this.config.cols),
      '-y', String(this.config.rows),
      '-c', cwd,
      ...paneEnvironment(spec).flatMap(entry => ['-e', entry]),
      this.config.shellPath,
      ...this.config.shellArgs,
    ]
    try {
      await this.tmux(args)
      await this.tmux(['set-option', '-t', target, 'history-limit', String(this.config.historyLimit)])
      await this.tmux(['set-option', '-t', target, 'remain-on-exit', 'on'])
    } catch (error) {
      throw new TerminalError(
        `terminal-tmux: could not start tmux session (tmux 3.2+ required): ${error instanceof Error ? error.message : String(error)}`,
        'INIT_REJECTED',
      )
    }
    const pidOut = await this.tmux(['display-message', '-p', '-t', target, '#{pane_pid}'])
    const pid = Number.parseInt(pidOut.trim(), 10) || 0
    const session = new TmuxSession(target, pid, this.tmux, this.config, shellName)
    try {
      await session.initialize(spec.signal)
      return session
    } catch (error) {
      return rejectAfterStartupCleanup(error, () => session.close('tmux startup failed'))
    }
  }
}

/** Register the tmux terminal backend. */
export function apply(ctx: Context, config: Config): void {
  const resolved = resolveConfig(config)
  validateConfig(resolved)
  ctx.terminals.registerBackend(new TmuxTerminalBackend(ctx, resolved))
}
