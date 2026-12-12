/**
 * Cordis plugin: refuses agent browser tool calls while the human drives, frees the tab on the next user turn,
 * and gives the agent the hand-back note. Wiring only; the logic is in `host-logic.ts`.
 * Written without a build: not compiled or run against a live Host.
 * @module @deepseek-ai/dsh-experimental-browser-handoff/host
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { PreStepDecision } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import type { ContextFormed } from '@deepseek-ai/dsh-llm'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'
import { HostGuard } from './host-logic.ts'

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'browser-handoff': { kind: 'browser-handoff' } & ContextFormed
  }
}

export const name = 'browser-handoff'

/** Plugin config. */
export interface Config {
  /** Origins the agent may open even when a sign-in or payment rule would refuse them. Usually empty. */
  allowOrigins?: string[]
  /** Let delegated subagents drive the browser. Not enforced yet: every caller is treated as the main agent. */
  allowSubagents?: boolean
}

export const Config: z<Config> = z.object({
  allowOrigins: z.array(z.string()).default([]),
  allowSubagents: z.boolean().default(false),
})

let active: HostGuard | undefined

/** The loaded plugin's guard, for a control route that flips take-over state for a Session. Undefined until `apply` runs. */
export function getHostGuard(): HostGuard | undefined { return active }

export function apply(ctx: Context, config: Config): void {
  const guard = new HostGuard({ allowOrigins: config.allowOrigins ?? [], allowSubagents: config.allowSubagents ?? false })
  active = guard
  ctx.effect(() => () => { if (active === guard) active = undefined }, 'browser-handoff: guard')

  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    const verdict = guard.admit(exec.agent?.session, exec.name, exec.arguments)
    if (!verdict.allow) return { kind: 'deny', reason: verdict.reason }
    return next()
  })

  ctx.on('agent/pre-step', async ({ agent, messages }, next): Promise<PreStepDecision> => {
    const session = agent.session
    guard.onStep(session, messages.some(message => message.source.kind === 'user'))
    const decision = await next()
    if (decision.kind !== 'enter') return decision
    const text = guard.takeHandBackText(session)
    if (text === undefined) return decision
    const notice = createUserMessage({
      content: [{ type: 'text', text }],
      source: { kind: 'browser-handoff', form: 'notice', summary: 'browser hand-back' },
    })
    return { ...decision, messages: [...decision.messages, notice] }
  })
}
