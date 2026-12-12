/**
 * Host Remote for the human side of the hand-off: Take over and Hand back reach the same registry
 * that the guard plugin in `host.ts` reads. Written without a build: not compiled or run.
 * @module @deepseek-ai/dsh-experimental-browser-handoff/remote-service
 */

import { Context, Service } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type {} from '@deepseek-ai/dsh-session'
import { AGENT_TAB, type HostGuard } from './host-logic.ts'
import { getHostGuard } from './host.ts'
import type {
  BrowserHandoffResult,
  BrowserHandoffSetDriverRequest,
  BrowserHandoffState,
} from './remote-types.ts'

export type * from './remote-types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    browserHandoff: BrowserHandoffService
  }
}

/**
 * Backs the generated `ctx.remote.browserHandoff` namespace. Load it together with the `host` guard plugin:
 * without the guard there is no registry, and every call answers `session-not-live`.
 */
export class BrowserHandoffService extends TypertRemoteService {
  static inject = ['sessions']

  constructor(ctx: Context) {
    super(ctx, 'browserHandoff')
  }

  protected [Service.init](): void {}

  /**
   * Take over or hand back the agent's browser for one live Session. A hand-back queues the note for the
   * next user turn, and the agent may act again only when that turn begins.
   * @param request - Session, new driver and optional note.
   * @returns the resulting driver, or `session-not-live`.
   */
  @Remote('setDriver')
  setDriver(request: BrowserHandoffSetDriverRequest): Promise<BrowserHandoffResult> {
    const guard = this.guardFor(request.sessionId)
    if (guard === undefined) return Promise.resolve(this.notLive(request.sessionId))
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the client face's ISessions hides get; this Host-only service is typed against the client Context.
    const registry = guard.registry((this.ctx.sessions as any).get(request.sessionId)!)
    if (request.driver === 'human') registry.takeOver(AGENT_TAB)
    else registry.handBack(AGENT_TAB, request.note ?? '')
    return Promise.resolve(this.current(guard, request.sessionId))
  }

  /**
   * Read who drives one live Session's agent browser.
   * @param request - Session identity.
   * @returns the current driver, or `session-not-live`.
   */
  @Remote('state')
  getState(request: { readonly sessionId: string }): Promise<BrowserHandoffResult> {
    const guard = this.guardFor(request.sessionId)
    return Promise.resolve(guard === undefined ? this.notLive(request.sessionId) : this.current(guard, request.sessionId))
  }

  private guardFor(sessionId: string): HostGuard | undefined {
    // The registry is keyed by the live Session object, so a Session that is not live has no browser to control.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the client face's ISessions hides get; this Host-only service is typed against the client Context.
    return (this.ctx.sessions as any).get(sessionId) === undefined ? undefined : getHostGuard()
  }

  private current(guard: HostGuard, sessionId: string): BrowserHandoffResult {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- see guardFor.
    const session = (this.ctx.sessions as any).get(sessionId)!
    const value: BrowserHandoffState = { sessionId, driver: guard.registry(session).get(AGENT_TAB)?.driver ?? 'agent' }
    return { ok: true, value }
  }

  private notLive(sessionId: string): BrowserHandoffResult {
    return { ok: false, error: { code: 'session-not-live', sessionId } }
  }
}

export const name = 'browser-handoff-remote'
export { BrowserHandoffService as default }
