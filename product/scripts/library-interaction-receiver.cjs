const { appendFile, mkdir, rename, rm, stat } = require('node:fs/promises');
const { join } = require('node:path');
const schema = require('../src/libraryInteractionSchema.json');

const metadata = new Set(['time', 'elapsed', 'session', 'sequence', 'event']);
function validInteractionBatch(body) {
  try {
    const lines = body.trim().split('\n');
    if (!lines.length || lines.length > 64) return false;
    return lines.every((line) => {
      const record = JSON.parse(line);
      if (!record || typeof record !== 'object' || typeof record.event !== 'string' || !Object.hasOwn(schema.events, record.event)) return false;
      if (!['time', 'elapsed', 'session', 'sequence'].every((key) => Number.isSafeInteger(record[key]) && record[key] >= 0)) return false;
      return Object.entries(record).every(([key, value]) => metadata.has(key)
        || (Object.hasOwn(schema.fields, key) && (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value)))));
    });
  } catch { return false; }
}

function createInteractionReceiver(directory) {
  let receiving = false;
  let announced = false;
  return (req, res) => {
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/x-ndjson') { res.writeHead(405).end(); return; }
    if (receiving) { res.writeHead(429).end(); return; }
    receiving = true;
    void (async () => {
      const chunks = [];
      let bytes = 0;
      req.setTimeout(5000, () => req.destroy());
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > 64_000) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks).toString('utf8');
      if (!validInteractionBatch(body)) { res.writeHead(400).end(); return; }
      await mkdir(directory, { recursive: true });
      const target = join(directory, 'interactions.jsonl');
      const size = await stat(target).then((info) => info.size, (error) => {
        if (error.code === 'ENOENT') return 0;
        throw error;
      });
      if (size + bytes > 12_000_000) {
        const previous = join(directory, 'interactions.previous.jsonl');
        await rm(previous, { force: true });
        await rename(target, previous);
      }
      await appendFile(target, body.trimEnd() + '\n');
      if (!announced) { console.info(`[tidyin] JS操作ログ ${target}`); announced = true; }
      res.writeHead(204).end();
    })().catch(() => { if (!res.headersSent) res.writeHead(500).end(); }).finally(() => { receiving = false; });
  };
}

module.exports = { createInteractionReceiver, validInteractionBatch };
