import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { inspect } from './inspect.mjs';
const fixture = () => JSON.parse(readFileSync(new URL('synthetic.json',import.meta.url)));
test('pair the summary to its immediately following surface replacement',()=>{
  const [r] = inspect(fixture()); assert.equal(r.replacementSeq,7); assert.equal(r.shadowedEstimate,24);
  assert.equal(r.summarizerUsage.cacheReadTokens,10); assert.equal(r.summarizerUsage.cacheWriteTokens,null);
  assert.equal(r.summary,undefined); assert.equal(r.originals[0].text,undefined);
});
test('opt in for text and signal missing originals instead of guessing',()=>{
  const [r] = inspect(fixture().slice(1),{includeText:true}); assert.equal(r.originals[0].available,false);
  assert.match(r.originals[1].text,/fixtures/); assert.match(r.summary,/Keep the default/);
});
test('a replacement without the exact range and source link is not paired',()=>{
  const log = fixture(); log[4].surfaceOp.endSeq = 3; assert.equal(inspect(log)[0].replacementSeq,null);
});
test('reject repeated sequence IDs',()=>{const log=fixture();log[1].seq=3;assert.throws(()=>inspect(log),/unique/);});
