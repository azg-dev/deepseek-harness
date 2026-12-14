/** tmux-backed terminal session: sends via send-keys, readiness via capture/pane probes. */

import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { TerminalError } from '@deepseek-ai/dsh-terminal'
import type {
  TerminalBackendSession,
  TerminalForegroundState,
  TerminalReadRequest,
  TerminalReadResult,
  TerminalSendOperation,
  TerminalSendRead,
  TerminalSendRequest,
  TerminalSendResult,
  TerminalSessionStatus,
  TerminalSignal,
  TerminalSignalResult,
  TerminalWaitReason,
} from '@deepseek-ai/dsh-terminal'
import type { ResolvedConfig } from './config.ts'
import {
  classifyPane,
  CONTROLLED_PROMPT,
  diffCapture,
  normalizeCapture,
  PANE_STATE_FORMAT,
  parsePaneState,
  type PaneState,
  type TmuxRun,
  utf8Tail,
} from './tmux.ts'

const execFileAsync = promisify(execFile)

class TmuxSendOperation implements TerminalSendOperation {
  private output = ''
  private truncated = false
  private finished = false
  private readonly promise = Promise.withResolvers<TerminalSendResult>()

  constructor(
    private readonly maxBytes: number,
    readonly startedAt: number,
    private readonly onCancel: () => void,
  ) {}

  get done(): Promise<TerminalSendResult> {
    return this.promise.promise
  }

  get settled(): boolean {
    return this.finished
  }

  append(text: string, truncated: boolean): void {
    if (this.finished) return
    if (text.length > 0) {
      const bounded = utf8Tail(this.output + text, this.maxBytes)
      this.output = bounded.text
      this.truncated = this.truncated || bounded.truncated || truncated
    } else if (truncated) {
      this.truncated = true
    }
  }

  settle(waitReason: TerminalWaitReason, sessionStatus: TerminalSessionStatus, foreground?: TerminalForegroundState): void {
    if (this.finished) return
    this.finished = true
    this.promise.resolve({
      viewport: this.output,
      waitReason,
      sessionStatus,
      truncated: this.truncated,
      ...foreground !== undefined ? { foreground } : {},
    })
  }

  fail(error: unknown): void {
    if (this.finished) return
    this.finished = true
    this.promise.reject(error)
  }

  readOutput(): TerminalSendRead {
    const delta = this.output
    const truncated = this.truncated
    this.output = ''
    this.truncated = false
    return { delta, truncated }
  }

  cancel(): boolean {
    if (this.finished) return false
    this.onCancel()
    return true
  }
}

/** Backend session wrapping one tmux session (one pane). */
export class TmuxSession implements TerminalBackendSession {
  motd = ''
  readonly pid: number
  private statusValue: TerminalSessionStatus = { kind: 'running' }
  private lastCapture = ''
  private lastOutputAt = Date.now()
  private captureTruncated = false
  private active: TmuxSendOperation | undefined
  private pollTimer: NodeJS.Timeout | undefined
  private deadlineTimer: NodeJS.Timeout | undefined
  private activeAbort: (() => void) | undefined
  private polling = false
  private closing = false
  private closePromise: Promise<void> | undefined

  constructor(
    private readonly target: string,
    pid: number,
    private readonly run: TmuxRun,
    private readonly config: ResolvedConfig,
    private readonly shellName: string,
  ) {
    this.pid = pid
  }

  /** Capture startup output through the same readiness contract as later sends. */
  async initialize(signal?: AbortSignal): Promise<void> {
    const operation = this.startSend({ text: '', submit: false, ...signal !== undefined ? { signal } : {} })
    const result = await operation.done
    if (result.waitReason === 'session_exit') throw new TerminalError('tmux shell exited during startup', 'STARTUP_EXITED')
    if (result.waitReason === 'timeout') throw new TerminalError('tmux shell did not reach readiness before startup timeout', 'STARTUP_TIMEOUT')
    this.motd = result.viewport
  }

  startSend(request: TerminalSendRequest): TerminalSendOperation {
    if (this.closing) throw new TerminalError('tmux session is closing', 'SESSION_CLOSING')
    if (this.statusValue.kind === 'exited') throw new TerminalError('tmux session has exited', 'SESSION_EXITED')
    if (this.active !== undefined) throw new TerminalError('tmux session already has an active send', 'SEND_ACTIVE')
    if (request.signal?.aborted === true) {
      const aborted = new Error('tmux send aborted before write')
      aborted.name = 'AbortError'
      throw aborted
    }
    const operation = new TmuxSendOperation(this.config.maxReadBytes, Date.now(), () => { this.interrupt() })
    this.active = operation
    this.lastOutputAt = Date.now()
    if (request.signal !== undefined) {
      const onAbort = (): void => { operation.cancel() }
      request.signal.addEventListener('abort', onAbort, { once: true })
      this.activeAbort = () => request.signal?.removeEventListener('abort', onAbort)
    }
    this.deadlineTimer = setTimeout(() => {
      if (this.active === operation) {
        const foreground = this.lastState !== undefined && this.lastState.currentCommand !== this.shellName
          ? { command: this.lastState.currentCommand, awaitingInput: false }
          : undefined
        this.settleActive('timeout', foreground)
      }
    }, this.config.timeoutMs)
    void this.writeInput(request).then(
      () => { this.schedulePoll(0) },
      (error: unknown) => { this.failActive(error) },
    )
    return operation
  }

  private lastState: PaneState | undefined

  private async writeInput(request: TerminalSendRequest): Promise<void> {
    if (this.active === undefined) return
    if (request.text.length > 0) {
      await this.run(['send-keys', '-t', this.target, '-l', '--', request.text])
    }
    if (request.submit) {
      await this.run(['send-keys', '-t', this.target, 'Enter'])
    }
  }

  private schedulePoll(delayMs = this.config.pollIntervalMs): void {
    if (this.active === undefined || this.polling) return
    if (this.pollTimer !== undefined) clearTimeout(this.pollTimer)
    this.pollTimer = setTimeout(() => {
      this.pollTimer = undefined
      void this.poll()
    }, delayMs)
  }

  private async probe(): Promise<{ state: PaneState; capture: string }> {
    const [stateOut, captureOut] = await Promise.all([
      this.run(['display-message', '-p', '-t', this.target, PANE_STATE_FORMAT]),
      this.run(['capture-pane', '-p', '-J', '-t', this.target, '-S', '-']),
    ])
    return { state: parsePaneState(stateOut), capture: normalizeCapture(captureOut) }
  }

  private async poll(): Promise<void> {
    const operation = this.active
    if (operation === undefined || this.polling) return
    this.polling = true
    try {
      const { state, capture } = await this.probe()
      this.lastState = state
      if (this.active !== operation || this.closing) return
      if (state.dead) {
        this.statusValue = { kind: 'exited', exitCode: state.deadStatus, signal: null }
        this.settleActive('session_exit')
        return
      }
      const diff = diffCapture(this.lastCapture, capture)
      this.lastCapture = capture
      if (diff.delta.length > 0 || diff.truncated) {
        if (diff.delta.length > 0) this.lastOutputAt = Date.now()
        this.captureTruncated = this.captureTruncated || diff.truncated
        operation.append(diff.delta, diff.truncated)
      }
      const idleForMs = Date.now() - this.lastOutputAt
      const readiness = classifyPane({
        state,
        capture,
        shellName: this.shellName,
        controlledPrompt: CONTROLLED_PROMPT,
        idleForMs,
        promptSilenceMs: this.config.promptSilenceMs,
        interactiveSilenceMs: this.config.interactiveSilenceMs,
      })
      if (readiness === 'shell_prompt') {
        this.settleActive('stdin_read', { command: state.currentCommand, awaitingInput: false })
        return
      }
      if (readiness === 'interactive_waiting') {
        this.settleActive('stdin_read', { command: state.currentCommand, awaitingInput: true })
        return
      }
      if (idleForMs >= this.config.idleSilenceMs) {
        this.settleActive('inferred_idle')
        return
      }
    } catch (error: unknown) {
      if (this.active === operation && !this.closing) {
        // A vanished tmux session is an exit, not a transient probe failure.
        if (await this.sessionGone()) {
          this.statusValue = { kind: 'exited', exitCode: null, signal: null }
          this.settleActive('session_exit')
        } else {
          this.failActive(error)
        }
      }
      return
    } finally {
      this.polling = false
      if (this.active !== undefined && !this.active.settled) this.schedulePoll()
    }
  }

  private async sessionGone(): Promise<boolean> {
    try {
      await this.run(['has-session', '-t', this.target])
      return false
    } catch {
      return true
    }
  }

  read(request: TerminalReadRequest): TerminalReadResult {
    // Synchronous contract: page the last capture retained by polling/spawn.
    const snapshot = this.lastCapture
    const lines = snapshot.length === 0 ? [] : snapshot.split('\n')
    const totalLines = lines.length
    const offset = request.offset ?? 0
    const count = request.count ?? 500
    if (!Number.isSafeInteger(offset) || offset < 0) throw new Error('tmux read offset must be a non-negative safe integer')
    if (!Number.isSafeInteger(count) || count <= 0) throw new Error('tmux read count must be a positive safe integer')
    if (offset >= totalLines) {
      return { text: '', totalLines, lineBegin: offset, lineEnd: offset, truncated: this.captureTruncated }
    }
    const end = totalLines - offset
    const start = Math.max(0, end - count)
    const requested = lines.slice(start, end).join('\n')
    const bounded = utf8Tail(requested, this.config.maxReadBytes)
    const returnedLines = bounded.text.length === 0 ? 0 : bounded.text.split('\n').length
    return {
      text: bounded.text,
      totalLines,
      lineBegin: offset,
      lineEnd: offset + returnedLines,
      truncated: this.captureTruncated || bounded.truncated,
    }
  }

  async signal(signal: TerminalSignal): Promise<TerminalSignalResult> {
    if (this.closing) throw new TerminalError('tmux session is closing', 'SESSION_CLOSING')
    const targetPgid = await this.foregroundPgid()
    if (signal === 'SIGINT') await this.run(['send-keys', '-t', this.target, 'C-c'])
    else if (signal === 'SIGTSTP') await this.run(['send-keys', '-t', this.target, 'C-z'])
    else await execFileAsync('kill', [`-${signal}`, '--', `-${targetPgid}`])
    return { delivered: true, targetPgid }
  }

  /** Foreground process group of the pane tty: the group whose STAT carries '+'. */
  private async foregroundPgid(): Promise<number> {
    const tty = (await this.run(['display-message', '-p', '-t', this.target, '#{pane_tty}'])).trim()
    const short = tty.replace(/^\/dev\//, '')
    const { stdout } = await execFileAsync('ps', ['-eo', 'pgid=,tty=,stat='])
    for (const line of stdout.split('\n')) {
      const fields = line.trim().split(/\s+/)
      if (fields.length >= 3 && fields[1] === short && fields[2]?.includes('+')) {
        const pgid = Number.parseInt(fields[0] ?? '', 10)
        if (Number.isSafeInteger(pgid)) return pgid
      }
    }
    return this.pid
  }

  status(): TerminalSessionStatus {
    return this.statusValue
  }

  close(reason: string): Promise<void> {
    this.closing = true
    if (this.closePromise !== undefined) return this.closePromise
    const closing = this.closeOnce(reason).catch((error: unknown) => {
      this.closePromise = undefined
      this.failActive(error)
      throw error
    })
    this.closePromise = closing
    return closing
  }

  private async closeOnce(reason: string): Promise<void> {
    this.stopTimers()
    try {
      await this.run(['kill-session', '-t', this.target])
    } catch (error: unknown) {
      if (await this.sessionGone() === false) {
        throw new Error(`tmux cleanup failed (${reason})`, { cause: error })
      }
    }
    this.statusValue = { kind: 'exited', exitCode: null, signal: null }
    this.settleActive('session_exit')
  }

  private interrupt(): void {
    if (this.active === undefined) return
    void this.run(['send-keys', '-t', this.target, 'C-c']).catch(() => {})
  }

  private stopTimers(): void {
    if (this.pollTimer !== undefined) clearTimeout(this.pollTimer)
    this.pollTimer = undefined
    if (this.deadlineTimer !== undefined) clearTimeout(this.deadlineTimer)
    this.deadlineTimer = undefined
  }

  private clearActive(): void {
    this.stopTimers()
    this.activeAbort?.()
    this.activeAbort = undefined
    this.active = undefined
  }

  private settleActive(waitReason: TerminalWaitReason, foreground?: TerminalForegroundState): void {
    const operation = this.active
    if (operation === undefined) return
    this.clearActive()
    if (this.captureTruncated) operation.append('', true)
    operation.settle(waitReason, this.statusValue, foreground)
  }

  private failActive(error: unknown): void {
    const operation = this.active
    if (operation === undefined) return
    this.clearActive()
    operation.fail(error)
  }
}
