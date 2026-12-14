/** Structured-brief construction for specialist handoff delegation. Pure and testable. */

/** One prior handoff inlined into a brief. */
export interface PriorHandoff {
  /** Path as the orchestrator referenced it. */
  path: string
  /** Markdown content (already size-bounded by the caller). */
  content: string
}

/** Input for one specialist brief. */
export interface HandoffBriefInput {
  /** Specialist name; doubles as the handoff filename. */
  name: string
  /** The one job this specialist owns. */
  job: string
  /** Rules the specialist must hold while working. */
  rules?: string[]
  /** Handoffs written by earlier specialists. */
  priorHandoffs?: PriorHandoff[]
  /** Absolute path the specialist must write its handoff to. */
  handoffPath: string
}

/** Handoff names double as filenames: keep them portable and traversal-free. */
export const HANDOFF_NAME_PATTERN = /^[a-z][a-z0-9-]{0,31}$/

/**
 * Validate a specialist name.
 * @param name - requested name.
 * @returns true when the name is safe as a handoff filename.
 */
export function isValidHandoffName(name: string): boolean {
  return HANDOFF_NAME_PATTERN.test(name)
}

/**
 * Build the complete prompt handed to a fresh-context specialist.
 * @param input - brief input.
 * @returns the prompt text.
 */
export function buildHandoffBrief(input: HandoffBriefInput): string {
  const rules = (input.rules ?? []).map(rule => `- ${rule}`).join('\n')
  const notes = (input.priorHandoffs ?? [])
    .map(handoff => `### ${handoff.path}\n\n${handoff.content.trimEnd()}`)
    .join('\n\n')
  return [
    `You are specialist "${input.name}" working for an orchestrator agent. You run in a fresh context: everything you know about the larger task is in this brief. Do exactly one job, write your handoff file, and finish.`,
    '',
    '## Job',
    '',
    input.job.trim(),
    '',
    '## Rules',
    '',
    rules.length > 0 ? rules : '(none)',
    '',
    '## Notes from prior agents',
    '',
    notes.length > 0 ? notes : '(none)',
    '',
    '## Handoff contract (required before you finish)',
    '',
    `Write your handoff as markdown to this exact path: ${input.handoffPath}`,
    'Use exactly these sections:',
    '',
    '```markdown',
    `# Handoff: ${input.name}`,
    '## Goal',
    '## Findings',
    '## Evidence',
    '## Open questions',
    '## Suggested next',
    '```',
    '',
    'Keep it under 200 lines. Another agent will act on it without seeing this conversation: every finding needs its evidence (a command, file path, or source), and open questions must say what you could not verify.',
    '',
    `Your final message is a 3-5 sentence summary of the outcome, then a last line exactly: HANDOFF: ${input.handoffPath}`,
  ].join('\n')
}
