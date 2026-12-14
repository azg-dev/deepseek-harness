import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const count = n => Number.isSafeInteger(n) && n >= 0 ? n : null;
const text = blocks => Array.isArray(blocks) ? blocks.filter(b => b?.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n') : '';
const usage = u => Object.fromEntries(['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'].map(k => [k,count(u?.[k])]));

export function inspect(events, { includeText = false } = {}) {
  if (!Array.isArray(events) || events.some((e,i) => count(e?.seq) === null || (i > 0 && events[i-1].seq >= e.seq))) throw new Error('Expected one ordered session event array with unique, explicit seq numbers');
  const bySeq = new Map(events.map(e => [e.seq,e]));
  return events.flatMap((e,i) => {
    if (e.type !== 'compaction/summary' || !e.data) return [];
    const d = e.data;
    const next = events[i+1];
    const range = d.shadowedRange;
    const replaces = next?.type === 'user/message' && next.seq === e.seq+1 && next.surfaceOp?.op === 'replace' && count(range?.start) !== null && count(range?.end) !== null && next.surfaceOp.startSeq === range.start && next.surfaceOp.endSeq === range.end && next.sourceEventSeqs?.includes(e.seq);
    const refs = Array.isArray(d.shadowedSeqs) ? d.shadowedSeqs.filter(s => count(s) !== null && s < e.seq) : [];
    return [{ compactionId:d.compactionId ?? null, summarySeq:e.seq, replacementSeq: replaces ? next.seq : null,
      shadowedEstimate:count(d.shadowedTokenCount), summaryCharacters:text(d.summary).length, summarizerUsage:usage(d.usage),
      originals:refs.map(seq => { const src = bySeq.get(seq); const blocks = src?.data?.message?.content ?? src?.data?.content ?? src?.data?.summary; return {seq,type:src?.type ?? null,available:!!src,...(includeText ? {text:src ? text(blocks) : null} : {})}; }), ...(includeText ? {summary:text(d.summary)} : {}) }];
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const args = process.argv.slice(2), paths = args.filter(x => x !== '--include-text');
    if (paths.length !== 1 || paths[0].startsWith('-')) throw new Error('Usage: node inspect.mjs <fixture.json> [--include-text]');
    process.stdout.write(JSON.stringify(inspect(JSON.parse(readFileSync(paths[0],'utf8')), {includeText: args.includes('--include-text')}),null,2)+'\n');
  } catch (err) { process.stderr.write(`${err.message}\n`); process.exitCode = 1; }
}
