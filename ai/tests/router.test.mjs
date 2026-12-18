import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../hooks/router.mjs';
import { inspectToolCall } from '../hooks/pre-tool-use.mjs';
import { readFileSync,readdirSync } from 'node:fs';
import path from 'node:path';
const cwd=path.resolve('fixture with spaces');
function fake(origin, calls) { return (cmd,args,opts)=>{calls.push({cmd,args,opts});return {status:0,stdout:args[0]==='config'?origin:cwd};}; }
test('tidyin including old branch routes without branch dependency',()=>{const calls=[];assert.equal(route({cwd},'session-start',fake('git@github.com:da11111111/tidyin.git',calls)),0);assert.equal(calls.length,3);assert.equal(calls[2].opts.cwd,cwd);});
test('unrelated repo skipped',()=>{const calls=[];assert.equal(route({cwd},'pre-tool-use',fake('https://github.com/other/repo',calls)),0);assert.equal(calls.length,2);});
test('invalid input and git failure diagnosed',()=>{assert.throws(()=>route({},'session-start'));assert.throws(()=>route({cwd},'session-start',()=>({error:new Error('git missing')})));});
test('blocked and normal git operations',()=>{assert.ok(inspectToolCall({tool_name:'exec_command',tool_input:{command:'git push --no-verify'}}));assert.equal(inspectToolCall({tool_name:'exec_command',tool_input:{command:'git status'}}),null);});
test('legacy skill content remains synchronized',()=>{const root=new URL('../../',import.meta.url);for(const name of readdirSync(new URL('.agents/skills/',root))){assert.equal(readFileSync(new URL('ai/skills/'+name+'/SKILL.md',root),'utf8'),readFileSync(new URL('.agents/skills/'+name+'/SKILL.md',root),'utf8'));}});
