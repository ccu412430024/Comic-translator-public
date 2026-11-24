import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const source=await readFile(new URL('../chrome-extension/frame-utils.js',import.meta.url),'utf8');
const {pageMatch}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const paper=(index,color=120)=>({index,width:1284,height:1844,rgba:Buffer.alloc(32*48*4,color).toString('base64')});
test('paper validation ignores viewport placement but checks every physical page',()=>{
  const expected=[paper(43),paper(44,210)];
  assert.equal(pageMatch(expected,[paper(44,210),paper(43)]).matched,true);
  assert.equal(pageMatch(expected,[paper(43),paper(44,190)]).matched,false);
  assert.equal(pageMatch(expected,[paper(43),paper(45,210)]).matched,false);
  assert.equal(pageMatch(expected,[paper(43)]).matched,false);
  assert.equal(pageMatch(expected,[paper(43),paper(43)]).matched,false);
});
test('missing and malformed signatures do not silently accept mismatched content',()=>{
  assert.equal(pageMatch(undefined,undefined),null);
  assert.equal(pageMatch([paper(1)],[{...paper(1),rgba:'%'.repeat(8192)}]).matched,false);
  assert.equal(pageMatch([paper(1)],[{...paper(1),width:1800,height:1000}]).matched,false);
  assert.equal(pageMatch([paper(1)],[{...paper(1),width:2568,height:3688}]).matched,true);
});
