import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = Buffer.concat(chunks);
let event;
try { event = JSON.parse(input.toString()); } catch { process.exit(0); }
const cwd = event.cwd;
if (typeof cwd !== 'string') process.exit(0);
const remote = spawnSync('git', ['config','--get','remote.origin.url'], {cwd, encoding:'utf8'});
if (remote.status !== 0 || !/^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)da11111111\/tidyin(?:\.git)?\/?$/i.test(remote.stdout.trim())) process.exit(0);
const name = process.argv[2];
if (!['session-start','pre-tool-use'].includes(name)) process.exit(1);
const result = spawnSync(process.execPath,[fileURLToPath(new URL('./'+name+'.mjs',import.meta.url))],{cwd,input,stdio:['pipe','inherit','inherit']});
process.exitCode = result.status ?? 1;
