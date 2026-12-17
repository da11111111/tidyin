// Parse all JavaScript in one V8 process. No modules are executed or linked.
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import { Script, SourceTextModule } from 'node:vm';

const files = JSON.parse(readFileSync(0, 'utf8'));
const errors = [];
for (const file of files) {
  const source = readFileSync(file, 'utf8').replace(/^#![^\n]*/, '');
  try {
    if (file.endsWith('.mjs')) new SourceTextModule(source, { identifier: file });
    else {
      try { new Script(Module.wrap(source), { filename: file }); }
      catch (error) {
        if (file.endsWith('.cjs')) throw error;
        new SourceTextModule(source, { identifier: file });
      }
    }
  } catch (error) { errors.push(file + ' ' + error.message); }
}
if (errors.length) {
  console.error(errors.join('\n'));
  process.exitCode = 1;
}
