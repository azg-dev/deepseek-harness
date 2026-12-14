/**
 * Model-facing specialist delegation with a written-handoff contract, over one
 * configured `ctx.subagents` provider. Each delegation sends a structured brief
 * (one job, rules, notes from prior handoffs) to a fresh-context child that
 * must write its findings to a markdown handoff file before finishing, so a
 * chain of specialists can act on each other's notes without sharing context.
 * Ported from Decepticon's orchestrator/specialist pattern.
 * @module @deepseek-ai/dsh-tool-subagent-handoff
 */

import { mkdir, readFile } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { defineTool, ToolArgsError, ToolContextUnavailableError } from '@deepseek-ai/dsh-tools'
import type { ContentBlock } from '@deepseek-ai/dsh-llm'
import { assertSubagentMaxDepth, delegationDepthOf } from '@deepseek-ai/dsh-subagent'
import type {} from '@deepseek-ai/dsh-working-directory'
import { buildHandoffBrief, isValidHandoffName, type PriorHandoff } from './brief.ts'

/** Human-readable name rule for error messages (mirrors HANDOFF_NAME_PATTERN in brief.ts). */
const NAME_RULE = '^[a-z][a-z0-9-]{0,31}$'

export { buildHandoffBrief, isValidHandoffName } from './brief.ts'

export const name = 'tool-subagent-handoff'
export const inject = ['tools', 'subagents', 'systemPrompt', 'workingDirectory']

/** Guidance section this tool registers under. */
const HANDOFF_SECTION = 'tool:subagent-handoff'

/** Config: which registered provider this tool delegates to, plus handoff defaults. */
export interface Config {
  /** The `ctx.subagents` provider name to start runs on (e.g. `spawn`). Fresh-context providers only: the brief carries the whole task. */
  provider: string
  /** Model-facing tool name (default `delegate_handoff`). */
  toolName?: string
  /** Handoff directory, resolved against the calling agent's working directory (default `.dsh/handoffs`). */
  handoffDir?: string
  /** Per-file cap when inlining a prior handoff into a brief (default 65536). */
  maxHandoffBytes?: number
  /**
   * Maximum child depth: a non-negative safe integer (`0` forbids delegation),
   * or `'provider-managed'` to send no cap. Omission reads the current Host
   * subagent depth setting (default `1`) at each delegation.
   */
  maxDepth?: number | 'provider-managed'
}

export const Config: z<Config> = z.object({
  provider: z.string().required(),
  toolName: z.string().default('delegate_handoff'),
  handoffDir: z.string().default('.dsh/handoffs'),
  maxHandoffBytes: z.number().default(64 * 1024),
  maxDepth: z.union([z.natural().max(Number.MAX_SAFE_INTEGER), z.const('provider-managed' as const)]),
})

/** Bound one inlined handoff to the configured byte cap, keeping the head where the goal and findings start. */
function boundHandoff(content: string, maxBytes: number): string {
  if (Buffer.byteLength(content) <= maxBytes) return content
  const marker = '\n\n[handoff truncated at the configured byte cap]'
  const budget = Math.max(0, maxBytes - Buffer.byteLength(marker))
  let text = content
  while (Buffer.byteLength(text) > budget) text = text.slice(0, Math.max(0, text.length - 1024))
  return `${text}${marker}`
}

/**
 * Install the handoff delegation tool.
 * @param ctx - Context that owns the registrations.
 * @param config - tool configuration.
 */
export function apply(ctx: Context, config: Config): void {
  if (config.maxDepth !== 'provider-managed') assertSubagentMaxDepth(config.maxDepth)
  const toolName = config.toolName ?? 'delegate_handoff'
  const handoffDir = config.handoffDir ?? '.dsh/handoffs'
  const maxHandoffBytes = config.maxHandoffBytes ?? 64 * 1024

  const definition = defineTool({
    name: toolName,
    guidance: {
      section: HANDOFF_SECTION,
      order: 'TOOL_SUBAGENT',
      retirement: 'The handoff delegation tool is no longer available. Its instructions no longer apply.',
      text: available => `Break multi-part work into specialists with ${available.map(name => `\`${name}\``).join(' or ')}: give each one a single job, the rules it must hold, and the handoff files of the specialists it builds on. A specialist works in a fresh context, so the brief is all it knows; it writes its findings to a handoff file before finishing, and its completion notice carries a summary and the handoff path. Chain specialists by passing prior handoff paths forward instead of re-explaining. Start independent delegations together in one assistant message; when only waiting for results remains, end your turn instead of polling. The concurrency limit of all the subagents is ${ctx.subagents.maxActiveSubagents}.`,
    },
    description:
      'Delegate one focused job to a specialist subagent that works in a fresh context and writes a markdown handoff '
      + 'file before finishing. Use this for orchestrated multi-step work - research, implementation, review stages - '
      + 'where each step should start clean and leave notes the next specialist (or you) can act on. The specialist '
      + 'receives only what you put in the brief: its job, its rules, and the prior handoff files you name. This tool '
      + 'starts the specialist and immediately returns its name; the runtime delivers its completion notice, which '
      + 'carries the summary and the handoff path.',
    parameters: {
      description: {
        type: 'string',
        required: true,
        description: 'A short (3-5 word) description of the delegated job, for display.',
      },
      name: {
        type: 'string',
        required: true,
        description: 'Specialist name, unique among the subagents you create: lower-case letters, digits, and hyphens, '
          + 'starting with a letter, at most 32 characters. It doubles as the handoff filename (<handoff dir>/<name>.md).',
      },
      job: {
        type: 'string',
        required: true,
        description: 'The single, self-contained job for this specialist. It does not share this conversation\'s '
          + 'context, so state everything it needs that the handoffs do not already cover.',
      },
      rules: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional hard rules the specialist must hold (e.g. "do not modify files outside src/", "no network access").',
      },
      handoffs: {
        type: 'array',
        items: { type: 'string' },
        description: 'Optional paths of handoff files written by earlier specialists, resolved against your working '
          + 'directory. Their contents are inlined into the brief.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: { type: 'string', required: true, const: 'activation' },
          name: { type: 'string', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: `started subagent ${value.name}` }],
      presentationMeta: (_args, value) => ({ kind: value.kind, name: value.name }),
    },
    isConcurrencySafe: () => true,
    async execute(args, exec) {
      const parent = exec.agent
      if (!parent) {
        throw new ToolContextUnavailableError('handoff delegation requires a calling agent (exec.agent was undefined)')
      }
      const provider = ctx.subagents.getProvider(config.provider)
      if (provider === undefined) {
        throw new ToolContextUnavailableError(`subagent provider "${config.provider}" is not registered`)
      }
      const specialist = args.name as string
      if (!isValidHandoffName(specialist)) {
        throw new ToolArgsError([`name must match ${NAME_RULE} (it doubles as the handoff filename)`])
      }
      const base = await ctx.workingDirectory.ensure(parent, exec.signal)
      const dir = resolve(base, handoffDir)
      await mkdir(dir, { recursive: true })
      const handoffPath = join(dir, `${specialist}.md`)

      const priorHandoffs: PriorHandoff[] = []
      for (const requested of (args.handoffs as string[] | undefined) ?? []) {
        const abs = resolve(base, requested)
        if (abs !== base && !abs.startsWith(`${base}${sep}`)) {
          throw new ToolArgsError([`handoff path escapes the working directory: ${requested}`])
        }
        let content: string
        try {
          content = await readFile(abs, 'utf8')
        } catch {
          throw new ToolArgsError([`handoff file not readable: ${requested}`])
        }
        priorHandoffs.push({ path: requested, content: boundHandoff(content, maxHandoffBytes) })
      }

      const requestedRules = args.rules as string[] | undefined
      const prompt = buildHandoffBrief({
        name: specialist,
        job: args.job as string,
        ...requestedRules !== undefined ? { rules: requestedRules } : {},
        priorHandoffs,
        handoffPath,
      })
      const maxDepth = ctx.subagents.resolveMaxDepth(config.maxDepth)
      const started = await ctx.subagents.startActivation({
        provider: config.provider,
        label: args.description as string,
        name: specialist,
        prompt: [{ type: 'text', text: prompt }] as ContentBlock[],
        parent,
        ...maxDepth !== undefined ? { maxDepth } : {},
        signal: exec.signal,
        delivery: 'parent',
      })
      return { kind: 'activation' as const, name: started.name }
    },
  })
  ctx.effect(() => ctx.tools.register(definition))

  ctx.systemPrompt.context({
    name: `tool:${toolName}:depth`,
    order: ctx.systemPrompt.getContextOrder('SUBAGENT_DELEGATION'),
    text: (context) => {
      if (context.agent === undefined) return ''
      const maxDepth = ctx.subagents.resolveMaxDepth(config.maxDepth)
      if (maxDepth === undefined) return ''
      const depth = delegationDepthOf(context.agent)
      if (depth < maxDepth) return ''
      return `Delegation depth for \`${toolName}\`: current ${depth}, maximum ${maxDepth}, remaining levels 0.`
        + ` Do not call \`${toolName}\` at this depth; carry out the work directly.`
    },
  })
}
