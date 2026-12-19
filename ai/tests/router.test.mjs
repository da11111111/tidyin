import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../hooks/router.mjs';
import { inspectToolCall } from '../hooks/pre-tool-use.mjs';
import { readFileSync,readdirSync,writeFileSync,existsSync } from 'node:fs';
import path from 'node:path';
const cwd=path.resolve('fixture with spaces');
function fake(origin, calls) { return (cmd,args,opts)=>{calls.push({cmd,args,opts});return {status:0,stdout:args[0]==='remote'?origin:cwd};}; }
test('tidyin including old branch routes without branch dependency',()=>{const calls=[];assert.equal(route({cwd},'session-start',fake('git@github.com:da11111111/tidyin.git',calls)),0);assert.equal(calls.length,3);assert.equal(calls[2].opts.cwd,cwd);});
test('unrelated repo skipped',()=>{const calls=[];assert.equal(route({cwd},'pre-tool-use',fake('https://github.com/other/repo',calls)),0);assert.equal(calls.length,2);});
test('invalid input and git failure diagnosed',()=>{assert.throws(()=>route({},'session-start'));assert.throws(()=>route({cwd},'session-start',()=>({error:new Error('git missing')})));});
test('blocked and normal git operations',()=>{assert.ok(inspectToolCall({tool_name:'exec_command',tool_input:{command:'git push --no-verify'}}));assert.equal(inspectToolCall({tool_name:'exec_command',tool_input:{command:'git status'}}),null);});
const requiredGuard = "対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。";
function validSkill(body,name) { const m=body.replace(/\r\n/g,'\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);return !!m && m[1].split('\n').filter(l=>l.startsWith('name:')).length===1 && m[1].split('\n').includes('name: '+name) && m[1].split('\n').filter(l=>/^description\s*:/.test(l)).length===1 && /^description:[ \t]*\S[^\n]*$/m.test(m[1]) && m[2].split('\n').includes(requiredGuard); }
test('all required plugin skills exist with repository guard',()=>{const root=new URL('../skills/',import.meta.url);const names=["tidyin-branch-strategy","tidyin-ci-operations","tidyin-development","tidyin-expo-server-logs","tidyin-pr-creation","tidyin-progress-reporting"];if(existsSync(new URL('tidyin-ci-start/SKILL.md',root)))names.push("tidyin-ci-start");names.sort();assert.deepEqual(readdirSync(root).sort(),names);for(const name of names){const body=readFileSync(new URL(name+'/SKILL.md',root),'utf8');assert.ok(validSkill(body,name),name);assert.equal(validSkill(body.replace(requiredGuard,''),name),false);assert.equal(validSkill(body.replace('name: '+name,'name: wrong'),name),false);assert.equal(validSkill(body.replace(/^description:.*$/m,'description:'),name),false);assert.equal(validSkill(body.replace(/^description:.*$/m,l=>l+'\ndescription: duplicate'),name),false);}});

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const cleanGitEnvironment = { ...process.env };
for (const name of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR']) delete cleanGitEnvironment[name];
test('real git checkout and hook subprocess',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'tidyin fixture '));
 const git=(...args)=>{const r=spawnSync('git',args,{cwd:dir,encoding:'utf8',env:cleanGitEnvironment});assert.equal(r.status,0,r.stderr);return r.stdout;};
 try {
  git('init');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-m','old');git('branch','old-branch');git('checkout','-b','current-branch');writeFileSync(path.join(dir,'current-hook.mjs'),'// fixture');git('add','current-hook.mjs');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','current');assert.ok(existsSync(path.join(dir,'current-hook.mjs')));git('checkout','old-branch');assert.equal(git('branch','--show-current').trim(),'old-branch');assert.equal(existsSync(path.join(dir,'current-hook.mjs')),false);
  git('remote','add','origin','https://github.com/da11111111/tidyin.git');
  const hook=(command,eventName='pre-tool-use')=>spawnSync(process.execPath,[fileURLToPath(new URL('../hooks/router.mjs',import.meta.url)),eventName],{input:JSON.stringify({cwd:dir,tool_name:'exec_command',tool_input:{command}}),encoding:'utf8',env:cleanGitEnvironment});
  let r=hook('', 'session-start');assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).hookSpecificOutput.hookEventName,'SessionStart');assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext,/spec\/INDEX\.md/);
  r=hook('git push --no-verify');assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision,'deny');
  r=hook('git status');assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'');
  git('remote','set-url','origin','https://github.com/other/repo.git');r=hook('git push --no-verify');assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'');
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('tool workdir overrides session cwd',()=>{const calls=[];const other=path.resolve('other workspace');assert.equal(route({cwd,tool_input:{workdir:other}},'pre-tool-use',fake('https://github.com/other/repo',calls)),0);assert.equal(calls[0].opts.cwd,other);const target=[];assert.equal(route({cwd:other,tool_input:{workdir:cwd}},'pre-tool-use',fake('https://github.com/da11111111/tidyin.git',target)),0);assert.equal(target[2].opts.cwd,cwd);});

test('real cross-repository workdir and missing directory',()=>{
 const base=mkdtempSync(path.join(tmpdir(),'tidyin cross '));
 try {
  const target=path.join(base,'target'), other=path.join(base,'other');
  for(const [dir,origin] of [[target,'https://github.com/da11111111/tidyin.git'],[other,'https://github.com/other/repo.git']]){
   for(const args of [['init',dir],['-C',dir,'remote','add','origin',origin]]){const r=spawnSync('git',args,{encoding:'utf8',env:cleanGitEnvironment});assert.equal(r.status,0,r.stderr);}
  }
  const invoke=(cwd,workdir)=>spawnSync(process.execPath,[fileURLToPath(new URL('../hooks/router.mjs',import.meta.url)),'pre-tool-use'],{input:JSON.stringify({cwd,tool_name:'exec_command',tool_input:{workdir,command:'git push --no-verify'}}),encoding:'utf8',env:cleanGitEnvironment});
  let r=invoke(other,target);assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision,'deny');
  r=invoke(target,other);assert.equal(r.status,0,r.stderr);assert.equal(r.stdout.trim(),'');
  r=invoke(other,'../target');assert.equal(r.status,0,r.stderr);assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision,'deny');
  r=invoke(other,'../missing');assert.notEqual(r.status,0);assert.match(r.stderr,/tidyin-plugin/);
 } finally {rmSync(base,{recursive:true,force:true});}
});

test('CI start skill requires the IPA input and delegates CI operations',()=>{
 const root=new URL('../skills/',import.meta.url);
 if(!existsSync(new URL('tidyin-ci-start/SKILL.md',root)))return;
 const start=readFileSync(new URL('tidyin-ci-start/SKILL.md',root),'utf8');
 const operations=readFileSync(new URL('tidyin-ci-operations/SKILL.md',root),'utf8');
 assert.match(start,/IPA取得が依頼に含まれる場合は必ず `true` にします/);
 assert.match(start,/既定値は `false` です/);
 assert.match(start,/tidyin-ci-operations/);
 assert.match(operations,/\[tidyin-ci-start Skill\]\(\.\.\/tidyin-ci-start\/SKILL\.md\)/);
});