import { spawnSync } from 'node:child_process';

const rootResult = spawnSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' });
const root = rootResult.status === 0 ? rootResult.stdout.trim() : process.cwd();
const guidance = [
  'tidyin作業では、このリポジトリのAGENTS.mdとspec/INDEX.mdを先に確認してください。',
  '対象IDの確定仕様・TBD区分・テストを照合し、仕様変更を推測で行わないでください。',
  '仕様文書はspec/が正本です。変更時はDECISION_REGISTER.jsonと仕様追跡台帳を確認してください。',
  '通常の作業工程で停止せず、実装・検査・修正を続けてください。main反映はユーザーの明示的なリリース判定後だけです。',
].join('\n');

console.log(JSON.stringify({
  hookSpecificOutput: {
    hookEventName: 'SessionStart',
    additionalContext: `作業リポジトリ: ${root}\n${guidance}`,
  },
}));
