import test from 'node:test';
import assert from 'node:assert/strict';
import { route } from '../hooks/router.mjs';
import { inspectToolCall } from '../hooks/pre-tool-use.mjs';
import { processWorkflowEvent, isReadOnlyShell } from '../hooks/workflow-state.mjs';
import { readFileSync,readdirSync,writeFileSync,existsSync } from 'node:fs';
import path from 'node:path';
const cwd=path.resolve('fixture with spaces');
function fake(origin, calls) { return (cmd,args,opts)=>{calls.push({cmd,args,opts});return {status:0,stdout:args[0]==='remote'?origin:cwd};}; }
test('tidyin including old branch routes without branch dependency',()=>{const calls=[];assert.equal(route({cwd},'session-start',fake('git@github.com:da11111111/tidyin.git',calls)),0);assert.equal(calls.length,3);assert.equal(calls[2].opts.cwd,cwd);});
test('unrelated repo skipped',()=>{const calls=[];assert.equal(route({cwd},'pre-tool-use',fake('https://github.com/other/repo',calls)),0);assert.equal(calls.length,2);});
test('invalid input and git failure diagnosed',()=>{assert.throws(()=>route({},'session-start'));assert.throws(()=>route({cwd},'session-start',()=>({error:new Error('git missing')})));});
test('blocked and normal git operations',()=>{assert.ok(inspectToolCall({tool_name:'exec_command',tool_input:{command:'git push --no-verify'}}));assert.equal(inspectToolCall({tool_name:'exec_command',tool_input:{command:'git status'}}),null);});
const requiredGuard = "対象確認: 作業開始前に現在の作業ディレクトリで `git remote get-url origin` を実行し、GitHubの da11111111/tidyin リポジトリであることを確認する。一致しない、取得できない、または不明な場合はこのSkillを適用せず、変更・公開範囲操作・CI操作を行わない。これは指示による制約であり強制的なアクセス制御ではない。";
const qualityKeys = ['designPrinciples', 'specConsistency', 'regressionPrevention', 'codeQuality', 'safety', 'performance', 'testQuality'];
const reviewSkills = ['tidyin-review-quality', 'tidyin-review-design-principles', 'tidyin-review-spec-consistency', 'tidyin-review-regression-prevention', 'tidyin-review-code-quality', 'tidyin-review-safety', 'tidyin-review-performance', 'tidyin-review-test-quality'];
const passingQuality = () => Object.fromEntries(qualityKeys.map(key => [key, { result: 'pass', evidence: '確認した根拠 ' + key }]));

test('both reviewers require the complete review skills and record each criterion', () => {
 const root = new URL('../skills/', import.meta.url);
 const entry = readFileSync(new URL('tidyin-review-quality/SKILL.md', root), 'utf8');
 for (const [index, name] of reviewSkills.slice(1).entries()) {
  assert.ok(entry.includes('../'+name+'/SKILL.md'), name);
  const skill=readFileSync(new URL(name+'/SKILL.md',root),'utf8');
  assert.ok(skill.includes('qualityChecks.'+qualityKeys[index]), name);
 }
 for (const name of ['tidyin-specification.toml','tidyin-implementation.toml']) {
  const toml=readFileSync(new URL('../../.codex/agents/'+name,import.meta.url),'utf8');
  for (const skill of reviewSkills) assert.ok(toml.includes(skill), name+' '+skill);
  for (const term of ['毎回全文','読込に失敗','中止','qualityChecks','evidence']) assert.ok(toml.includes(term),name+' '+term);
 }
});
function validSkill(body,name) { const m=body.replace(/\r\n/g,'\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);return !!m && m[1].split('\n').filter(l=>l.startsWith('name:')).length===1 && m[1].split('\n').includes('name: '+name) && m[1].split('\n').filter(l=>/^description\s*:/.test(l)).length===1 && /^description:[ \t]*\S[^\n]*$/m.test(m[1]) && m[2].split('\n').includes(requiredGuard); }
test('all required plugin skills exist with repository guard',()=>{const root=new URL('../skills/',import.meta.url);const names=[...reviewSkills,"tidyin-branch-strategy","tidyin-ci-operations","tidyin-development","tidyin-expo-server-logs","tidyin-pr-creation","tidyin-progress-reporting"];if(existsSync(new URL('tidyin-ci-start/SKILL.md',root)))names.push("tidyin-ci-start");names.sort();assert.deepEqual(readdirSync(root).sort(),names);for(const name of names){const body=readFileSync(new URL(name+'/SKILL.md',root),'utf8');assert.ok(validSkill(body,name),name);assert.equal(validSkill(body.replace(requiredGuard,''),name),false);assert.equal(validSkill(body.replace('name: '+name,'name: wrong'),name),false);assert.equal(validSkill(body.replace(/^description:.*$/m,'description:'),name),false);assert.equal(validSkill(body.replace(/^description:.*$/m,l=>l+'\ndescription: duplicate'),name),false);}});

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

import * as fs from 'node:fs';

import { fingerprint, isDesign } from '../hooks/workflow-state.mjs';

test('cross-review gates, invalidation, failed verification and final push', () => {
 const dir = mkdtempSync(path.join(tmpdir(), 'tidyin cross review '));
 const storage = path.join(dir, 'state');
 const repo = path.join(dir, 'repo');
 const { mkdirSync } = fs;
 mkdirSync(repo);
 const git = (...args) => { const r = spawnSync('git', args, {cwd:repo, encoding:'utf8', env:cleanGitEnvironment}); assert.equal(r.status, 0, r.stderr); return r.stdout; };
 const file = (name, content) => { const p=path.join(repo,name); mkdirSync(path.dirname(p),{recursive:true}); writeFileSync(p, typeof content === 'string' ? content : JSON.stringify(content)); };
 const run = (kind, fields={}) => processWorkflowEvent({cwd:repo, session_id:'session', turn_id:'root', ...fields},kind,storage);
 const tool = (role, name, input) => run('pre-tool-use',{agent_id:role==='A'?'spec':role==='B'?'impl':undefined,tool_name:name,tool_input:input});
 const action = (role, name) => tool(role,'exec_command',{cmd:'node ai/hooks/workflow-command.mjs '+name});
 const patch = (role, name) => tool(role,'apply_patch',{command:'*** Update File: '+name+'\n'});
 const record = (name,data) => {
  if (name.startsWith('review-')) {
   const keys=name==='review-proposal'?['technical','impact','consistency']:['diff','design','tests'];
   data={unverified:[],qualityChecks:passingQuality(),checks:Object.fromEntries(keys.map(key=>[key,{result:data.verdict==='approve'?'pass':'fail',evidence:'確認した根拠 '+key}])),...data};
  }
  file('.codex/workflow/'+name+'.json',data);
 };
 try {
  git('init'); git('checkout','-b','phase18_fixture_implementation'); file('.gitignore','.codex/workflow/\n'); file('spec/DESIGN.md','initial'); file('src/app.js','initial'); git('add','.'); git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-m','initial');
  run('user-prompt-submit',{prompt:'変更してください'});
  assert.ok(patch('A','spec/DESIGN.md')); assert.ok(patch('B','src/app.js'));
  assert.ok(tool('main','exec_command',{cmd:'git push origin HEAD'}));
  run('subagent-start',{agent_type:'specification',agent_id:'spec',turn_id:'a'});
  run('subagent-start',{agent_type:'implementation',agent_id:'impl',turn_id:'b'});
  assert.ok(patch('A','spec/DESIGN.md')); assert.ok(patch('B','src/app.js')); assert.ok(patch('B','SPEC/DESIGN.md'));
  record('proposal',{proposal:'設計変更',sources:['spec/DESIGN.md'],impact:['src/app.js'],checks:['build']});
  assert.equal(action('A','propose'),null); assert.ok(action('A','review-proposal'));
  record('review-proposal',{verdict:'changes',evidence:['影響範囲を再確認']});
  assert.equal(action('B','review-proposal'),null); assert.ok(patch('A','spec/DESIGN.md'));
  record('review-proposal',{verdict:'approve',evidence:['未修正の再承認を試行']}); assert.ok(action('B','review-proposal'));
  record('proposal',{proposal:'指摘を反映した設計変更',sources:['spec/DESIGN.md'],impact:['src/app.js'],checks:['build']}); assert.equal(action('A','propose'),null);
  file('.codex/workflow/review-proposal.json',{verdict:'approve',evidence:['確認'],unverified:['影響範囲'],checks:{
   technical:{result:'pass',evidence:'根拠'},impact:{result:'unverified',evidence:'未確認'},consistency:{result:'pass',evidence:'根拠'}}});
  assert.ok(action('B','review-proposal'));
  const rejectInvalidQuality = (name, role, keys) => {
   const review={verdict:'approve',evidence:['確認'],unverified:[],qualityChecks:passingQuality(),
    checks:Object.fromEntries(keys.map(key=>[key,{result:'pass',evidence:'根拠 '+key}]))};
   const reject = data => { file('.codex/workflow/'+name+'.json',data); assert.ok(action(role,name)); };
   for (const key of qualityKeys) {
    const missing=structuredClone(review); delete missing.qualityChecks[key]; reject(missing);
    const empty=structuredClone(review); empty.qualityChecks[key].evidence=' '; reject(empty);
   }
   for (const result of ['fail','unverified','unknown']) {
    const invalid=structuredClone(review); invalid.qualityChecks.safety.result=result; reject(invalid);
   }
   reject({...review,unverified:['未検証事項']});
  };
  rejectInvalidQuality('review-proposal','B',['technical','impact','consistency']);
  record('review-proposal',{verdict:'approve',evidence:['現行コードと設計の対応を確認']});
  assert.equal(action('B','review-proposal'),null); assert.equal(patch('A','spec/DESIGN.md'),null);
  if (process.platform === 'win32') {
   const short=spawnSync('cmd.exe',['/d','/c','for %I in ("%TIDYIN_TEST_REPO%") do @echo %~sI'],
    {env:{...process.env,TIDYIN_TEST_REPO:repo},encoding:'utf8',windowsVerbatimArguments:true});
   assert.equal(short.status,0,short.stderr);
   const shortRepo=short.stdout.trim();
   assert.equal(fs.realpathSync.native(shortRepo),fs.realpathSync.native(repo));
   for (const name of ['spec/DESIGN.md',path.join(shortRepo,'spec/DESIGN.md')]) {
    assert.equal(run('pre-tool-use',{cwd:shortRepo,agent_id:'spec',tool_name:'apply_patch',tool_input:{command:'*** Update File: '+name+'\n'}}),null);
   }
  }
  const alias=path.join(dir,'repo-alias'); fs.symlinkSync(repo,alias,'junction');
  try {
   for (const name of ['spec/DESIGN.md',path.join(alias,'spec/DESIGN.md')]) {
    assert.equal(run('pre-tool-use',{cwd:alias,agent_id:'spec',tool_name:'apply_patch',tool_input:{command:'*** Update File: '+name+'\n'}}),null);
   }
  } finally { fs.unlinkSync(alias); }
  assert.ok(patch('B','src/app.js')); file('spec/DESIGN.md','approved design');
  record('seal',{evidence:'修正案と設計を照合'}); assert.equal(action('A','seal'),null);
  const outside=path.join(dir,'outside'), outsideLink=path.join(repo,'src/outside-link'), designLink=path.join(repo,'src/design-link');
  fs.mkdirSync(outside); fs.symlinkSync(outside,outsideLink,'junction'); fs.symlinkSync(path.join(repo,'spec'),designLink,'junction');
  try {
   assert.ok(patch('B','src/outside-link/new.js'));
   assert.ok(patch('B','src/design-link/DESIGN.md'));
  } finally { fs.unlinkSync(outsideLink); fs.unlinkSync(designLink); }
  assert.equal(patch('B','src/app.js'),null); assert.ok(patch('B','SPEC/DESIGN.md')); assert.ok(patch('B','.git/config')); file('src/app.js','implementation');
  record('submit',{selfReview:'差分と設計を照合'});
  record('verification',{exitCode:1,snapshot:fingerprint(repo),commands:['npm run check:build']});
  assert.ok(action('B','submit'));
  record('verification',{exitCode:0,snapshot:fingerprint(repo),commands:['npm run check:build']});
  assert.equal(action('B','submit'),null);
  rejectInvalidQuality('review-implementation','A',['diff','design','tests']);
  record('review-implementation',{verdict:'changes',evidence:['境界条件の修正が必要']}); assert.equal(action('A','review-implementation'),null);
  record('review-implementation',{verdict:'approve',evidence:['未修正の再承認を試行']}); assert.ok(action('A','review-implementation'));
  assert.ok(action('B','submit')); file('src/app.js','corrected implementation');
  record('verification',{exitCode:0,snapshot:fingerprint(repo),commands:['npm run check:build']}); assert.equal(action('B','submit'),null);
  record('review-implementation',{verdict:'approve',evidence:['差分と検証結果を確認']});
  assert.equal(action('A','review-implementation'),null);
  record('finalize',{evidence:'承認と検証を確認'}); assert.equal(action('main','finalize'),null);
  assert.equal(run('stop'),null);
  record('publish',{docsBranch:'phase18_sample_docs',implementationBranch:'phase18_sample_implementation',message:'approved'});
  assert.ok(action('B','publish')); assert.equal(action('main','publish'),null);
  assert.ok(tool('main','exec_command',{cmd:'git push --no-verify'}));
  assert.ok(tool('main','exec_command',{cmd:'git push origin HEAD:main'}));
  assert.ok(tool('main','exec_command',{cmd:'git push origin HEAD'}));
  assert.equal(tool('main','exec_command',{cmd:'git add .'}),null); git('add','.');
  assert.ok(tool('main','exec_command',{cmd:'git commit -m "reviewed"'}));
  file('src/app.js','changed after approval');
  assert.ok(tool('main','exec_command',{cmd:'git push origin HEAD'})); assert.equal(run('stop').decision,'block');
  assert.ok(action('B','submit'));
  file('spec/DESIGN.md','changed design');
  assert.ok(patch('B','src/app.js')); assert.ok(action('B','verify'));
  assert.equal(action('A','seal'),null);
  file('.codex/workflow/proposal.json',{proposal:'変更後',sources:['spec'],impact:['src'],checks:['test']});
  assert.ok(patch('A','spec/DESIGN.md')); assert.ok(action('A','seal')); assert.ok(action('B','review-implementation'));
  run('user-prompt-submit',{turn_id:'next',prompt:'次の依頼'});
  assert.ok(patch('B','src/app.js')); assert.ok(action('A','propose'));
 } finally { rmSync(dir,{recursive:true,force:true}); }
});

test('read-only commands and informational turns cannot modify files', () => {
 for (const command of ['git status','git diff --stat','Get-Content AGENTS.md']) assert.ok(isReadOnlyShell(command));
 for (const command of ['git status; git push','git diff > file','cat file | node','npm test','git diff --ext-diff']) assert.equal(isReadOnlyShell(command),false);
 const dir=mkdtempSync(path.join(tmpdir(),'tidyin status '));
 try {
  const run=(kind,fields={})=>processWorkflowEvent({cwd:dir,session_id:'s',turn_id:'t',...fields},kind,dir);
  run('user-prompt-submit',{prompt:'進捗は？'}); assert.equal(run('stop'),null);
  assert.ok(run('pre-tool-use',{tool_name:'apply_patch',tool_input:{command:'*** Update File: spec/DESIGN.md'}}));
 } finally {rmSync(dir,{recursive:true,force:true});}
});

test('documentation paths are classified regardless of case', () => {
 for (const file of ['README.md','ai/README.md','SPEC/DESIGN.md','ai/skills/tidyin-development/SKILL.md']) assert.ok(isDesign(file));
 assert.equal(isDesign('src/app.js'),false);
});

import { createHash } from 'node:crypto';
import { publishApproved } from '../hooks/workflow-publish.mjs';

test('publish splits approved changes into clean paired worktrees and uses normal pushes', () => {
 const base=mkdtempSync(path.join(tmpdir(),'tidyin publish '));
 const source=path.join(base,'source'), docs=path.join(base,'docs'), impl=path.join(base,'impl'), remote=path.join(base,'remote.git');
 const mkdir=(dir)=>fs.mkdirSync(dir,{recursive:true});
 const write=(file,data)=>{mkdir(path.dirname(file));writeFileSync(file,data);};
 const git=(cwd,...args)=>{const r=spawnSync('git',args,{cwd,encoding:'utf8',env:cleanGitEnvironment});assert.equal(r.status,0,r.stderr);return r.stdout;};
 try {
  mkdir(source); git(base,'init','--bare',remote); git(source,'init','-b','integration');
  git(source,'config','user.name','Test');git(source,'config','user.email','test@example.invalid');git(source,'config','core.hooksPath','.githooks');
  write(path.join(source,'.gitignore'),'.codex/workflow/\nproduct/node_modules/\n');
  write(path.join(source,'.githooks/pre-push'),'#!/bin/sh\nexit 0\n');fs.chmodSync(path.join(source,'.githooks/pre-push'),0o755);
  write(path.join(source,'spec/DESIGN.md'),'old');write(path.join(source,'src/app.js'),'old');
  git(source,'add','.');git(source,'update-index','--chmod=+x','.githooks/pre-push');git(source,'commit','-m','base');git(source,'remote','add','origin',remote);
  git(source,'worktree','add','-b','phase18_sample_docs',docs,'HEAD');git(source,'worktree','add','-b','phase18_sample_implementation',impl,'HEAD');
  mkdir(path.join(docs,'product/node_modules'));mkdir(path.join(impl,'product/node_modules'));mkdir(path.join(source,'.codex/workflow'));
  write(path.join(source,'spec/DESIGN.md'),'approved design');write(path.join(source,'src/app.js'),'approved code');
  const config={docsBranch:'phase18_sample_docs',implementationBranch:'phase18_sample_implementation',message:'approved'};
  const authorization={snapshot:fingerprint(source),head:git(source,'rev-parse','HEAD').trim(),configHash:createHash('sha256').update(JSON.stringify(config)).digest('hex')};
  assert.throws(()=>publishApproved(source,config,{...authorization,snapshot:'invalid'}));
  write(path.join(docs,'spec/DESIGN.md'),'unrelated');assert.throws(()=>publishApproved(source,config,authorization));
  write(path.join(docs,'spec/DESIGN.md'),'old');
  write(path.join(source,'product/node_modules/collision'),'source');git(source,'add','-f','product/node_modules/collision');
  write(path.join(impl,'product/node_modules/collision'),'untracked data');
  const stagedAuth={...authorization,snapshot:fingerprint(source)};
  assert.throws(()=>publishApproved(source,config,stagedAuth),/未追跡/);
  assert.equal(fs.readFileSync(path.join(impl,'product/node_modules/collision'),'utf8'),'untracked data');
  git(source,'reset','HEAD','--','product/node_modules/collision');rmSync(path.join(source,'product/node_modules/collision'));rmSync(path.join(impl,'product/node_modules/collision'));
  const history=publishApproved(source,config,authorization);
  assert.deepEqual(history.branches.map(b=>b.status),['pushed','pushed']);
  assert.equal(git(base,'--git-dir',remote,'show','phase18_sample_docs:spec/DESIGN.md'),'approved design');
  assert.equal(git(base,'--git-dir',remote,'show','phase18_sample_docs:src/app.js'),'old');
  assert.equal(git(base,'--git-dir',remote,'show','phase18_sample_implementation:src/app.js'),'approved code');
  assert.equal(git(base,'--git-dir',remote,'show','phase18_sample_implementation:spec/DESIGN.md'),'old');
 } finally {rmSync(base,{recursive:true,force:true});}
});
