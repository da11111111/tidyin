import { processWorkflowEvent } from './workflow-state.mjs';

try {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const event = JSON.parse(Buffer.concat(chunks).toString());
  const result = processWorkflowEvent(event, process.argv[2]);
  // Stop and SubagentStop require JSON output on a successful hook run.
  console.log(JSON.stringify(result ?? {}));
} catch (error) {
  console.error('[tidyin-workflow] ' + error.message);
  process.exitCode = 1;
}
