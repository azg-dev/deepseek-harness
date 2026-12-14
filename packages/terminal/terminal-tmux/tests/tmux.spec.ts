import { describe, expect, it } from 'vitest'
import {
  classifyPane,
  diffCapture,
  normalizeCapture,
  parsePaneState,
  sanitizeSessionName,
  utf8Tail,
} from '@deepseek-ai/dsh-terminal-tmux/src/tmux.ts'

const SHELL = 'bash'
const PROMPT = 'dsh> '

function state(overrides: Partial<ReturnType<typeof parsePaneState>> = {}) {
  return {
    currentCommand: SHELL,
    dead: false,
    deadStatus: null,
    cursorX: 0,
    cursorY: 0,
    pid: 1234,
    ...overrides,
  }
}

describe('sanitizeSessionName', () => {
  it('reduces unsafe characters', () => {
    expect(sanitizeSessionName('dsh', 'abc.def:ghi jkl')).toBe('dsh-abc-def-ghi-jkl')
  })
  it('keeps a safe alphabet untouched', () => {
    expect(sanitizeSessionName('dsh', 'aB3-_x')).toBe('dsh-aB3-_x')
  })
})

describe('parsePaneState', () => {
  it('parses a live pane', () => {
    expect(parsePaneState('bash\t0\t\t12\t3\t4321\n')).toEqual(state({ cursorX: 12, cursorY: 3, pid: 4321 }))
  })
  it('parses a dead pane with its exit status', () => {
    expect(parsePaneState('bash\t1\t2\t0\t0\t4321\n')).toEqual(state({ dead: true, deadStatus: 2, pid: 4321 }))
  })
  it('keeps deadStatus null on a live pane', () => {
    expect(parsePaneState('python\t0\t\t0\t0\t4321\n').deadStatus).toBeNull()
  })
})

describe('normalizeCapture', () => {
  it('drops trailing blank rows and trailing spaces', () => {
    expect(normalizeCapture('one   \ntwo\n\n\n')).toBe('one\ntwo')
  })
  it('keeps inner blank lines', () => {
    expect(normalizeCapture('one\n\ntwo')).toBe('one\n\ntwo')
  })
})

describe('classifyPane', () => {
  it('detects the controlled shell prompt after the prompt silence budget', () => {
    expect(classifyPane({
      state: state(), capture: '$ echo hi\nhi\ndsh>', shellName: SHELL, controlledPrompt: PROMPT,
      idleForMs: 300, promptSilenceMs: 300, interactiveSilenceMs: 2000,
    })).toBe('shell_prompt')
  })
  it('stays busy inside the prompt silence budget', () => {
    expect(classifyPane({
      state: state(), capture: 'dsh>', shellName: SHELL, controlledPrompt: PROMPT,
      idleForMs: 100, promptSilenceMs: 300, interactiveSilenceMs: 2000,
    })).toBe('busy')
  })
  it('detects an interactive program waiting for input', () => {
    expect(classifyPane({
      state: state({ currentCommand: 'python' }), capture: '>>> 1 + 1\n2\n>>>', shellName: SHELL,
      controlledPrompt: PROMPT, idleForMs: 2000, promptSilenceMs: 300, interactiveSilenceMs: 2000,
    })).toBe('interactive_waiting')
  })
  it('keeps a busy program busy before the interactive silence budget', () => {
    expect(classifyPane({
      state: state({ currentCommand: 'python' }), capture: '>>>', shellName: SHELL,
      controlledPrompt: PROMPT, idleForMs: 500, promptSilenceMs: 300, interactiveSilenceMs: 2000,
    })).toBe('busy')
  })
  it('does not treat a half-typed command line as a prompt', () => {
    expect(classifyPane({
      state: state(), capture: 'dsh> git stat', shellName: SHELL, controlledPrompt: PROMPT,
      idleForMs: 5000, promptSilenceMs: 300, interactiveSilenceMs: 2000,
    })).toBe('busy')
  })
  it('reports a dead pane', () => {
    expect(classifyPane({
      state: state({ dead: true, deadStatus: 0 }), capture: 'dsh>', shellName: SHELL,
      controlledPrompt: PROMPT, idleForMs: 5000, promptSilenceMs: 300, interactiveSilenceMs: 2000,
    })).toBe('dead')
  })
})

describe('diffCapture', () => {
  it('returns a pure append as the delta', () => {
    expect(diffCapture('dsh>', 'dsh> echo hi\nhi\ndsh>')).toEqual({ delta: ' echo hi\nhi\ndsh>', truncated: false })
  })
  it('returns nothing on an unchanged capture', () => {
    expect(diffCapture('dsh>', 'dsh>')).toEqual({ delta: '', truncated: false })
  })
  it('flags a full redraw as truncated and returns the overlap delta', () => {
    const previous = 'line1\nline2\nline3'
    const next = 'line2\nline3\nline4'
    expect(diffCapture(previous, next)).toEqual({ delta: '\nline4', truncated: true })
  })
  it('flags an unrecoverable redraw and returns the whole capture', () => {
    expect(diffCapture('aaa\nbbb', 'xxx\nyyy')).toEqual({ delta: 'xxx\nyyy', truncated: true })
  })
})

describe('utf8Tail', () => {
  it('keeps short text intact', () => {
    expect(utf8Tail('hello', 10)).toEqual({ text: 'hello', truncated: false })
  })
  it('cuts at a code point boundary', () => {
    const result = utf8Tail('abé日cd', 5)
    expect(result.truncated).toBe(true)
    expect(Buffer.byteLength(result.text)).toBeLessThanOrEqual(5)
  })
})
