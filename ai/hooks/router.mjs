import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
export function route(event, name, run = spawnSync) {
  if (!['session-start','pre-tool-use','user-prompt-submit','subagent-start','subagent-stop','stop'].includes(name)) throw new Error('unknown hook');
  if (!event || typeof event.cwd !== 'string' || !path.isAbsolute(event.cwd)) throw new Error('invalid cwd');
  const workdir = name === 'pre-tool-use' ? event.tool_input?.workdir : undefined;
  if (workdir !== undefined && (typeof workdir !== 'string' || !workdir.trim())) throw new Error('invalid tool workdir');
  const cwd = workdir === undefined ? event.cwd : path.resolve(event.cwd, workdir);
  const root = run('git',['rev-parse','--show-toplevel'],{cwd,encoding:'utf8'});
  if (root.error) throw root.error;
  if (root.status !== 0) {
    if (/not a git repository/i.test(root.stderr ?? '')) return 0;
    throw new Error('git root lookup failed');
  }
  const remote = run('git',['remote','get-url','origin'],{cwd,encoding:'utf8'});
  if (remote.error) throw remote.error;
  if (remote.status === 2 || (remote.status !== 0 && /No such remote/i.test(remote.stderr ?? ''))) return 0;
  if (remote.status !== 0) throw new Error('git origin lookup failed');
  if (!/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)da11111111\/tidyin(?:\.git)?\/?$/i.test(remote.stdout.trim())) return 0;
  const lifecycle = ['user-prompt-submit','subagent-start','subagent-stop','stop'].includes(name);
  const args = lifecycle
    ? [fileURLToPath(new URL('./workflow-event.mjs',import.meta.url)), name]
    : [fileURLToPath(new URL('./'+name+'.mjs',import.meta.url))];
  const result = run(process.execPath,args,{cwd,input:JSON.stringify(event),stdio:['pipe','inherit','inherit']});
  if (result.error) throw result.error;
  return result.status ?? 1;
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  try {
    const chunks=[];
    for await (const chunk of process.stdin) chunks.push(chunk);
    process.exitCode=route(JSON.parse(Buffer.concat(chunks).toString()),process.argv[2]);
  } catch(error) { console.error('[tidyin-plugin] '+error.message); process.exitCode=1; }
}
