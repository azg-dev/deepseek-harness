import { describe, expect, it } from 'vitest'
import { buildHandoffBrief, isValidHandoffName } from '@deepseek-ai/dsh-tool-subagent-handoff/src/brief.ts'

describe('isValidHandoffName', () => {
  it('accepts portable names', () => {
    expect(isValidHandoffName('recon-1')).toBe(true)
    expect(isValidHandoffName('a')).toBe(true)
  })
  it('rejects traversal and separators', () => {
    expect(isValidHandoffName('../etc')).toBe(false)
    expect(isValidHandoffName('a/b')).toBe(false)
    expect(isValidHandoffName('a.b')).toBe(false)
    expect(isValidHandoffName('1abc')).toBe(false)
    expect(isValidHandoffName('')).toBe(false)
  })
})

describe('buildHandoffBrief', () => {
  it('carries job, rules, prior handoffs, and the handoff contract', () => {
    const brief = buildHandoffBrief({
      name: 'recon',
      job: 'Map the repo layout',
      rules: ['no writes outside docs/'],
      priorHandoffs: [{ path: '.dsh/handoffs/survey.md', content: '# Handoff: survey\n## Findings\n- monorepo' }],
      handoffPath: '/work/.dsh/handoffs/recon.md',
    })
    expect(brief).toContain('specialist "recon"')
    expect(brief).toContain('## Job\n\nMap the repo layout')
    expect(brief).toContain('- no writes outside docs/')
    expect(brief).toContain('### .dsh/handoffs/survey.md')
    expect(brief).toContain('# Handoff: survey')
    expect(brief).toContain('/work/.dsh/handoffs/recon.md')
    expect(brief).toContain('HANDOFF: /work/.dsh/handoffs/recon.md')
    expect(brief).toContain('## Suggested next')
  })
  it('fills empty rules and notes explicitly', () => {
    const brief = buildHandoffBrief({ name: 'solo', job: 'x', handoffPath: '/w/.dsh/handoffs/solo.md' })
    expect(brief).toContain('## Rules\n\n(none)')
    expect(brief).toContain('## Notes from prior agents\n\n(none)')
  })
})
