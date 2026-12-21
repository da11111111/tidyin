const { getDefaultConfig } = require('expo/metro-config');
const { mkdir, writeFile, rename } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createInteractionReceiver } = require('./scripts/library-interaction-receiver.cjs');

const config = getDefaultConfig(__dirname);
const enhance = config.server.enhanceMiddleware;
const directory = join(tmpdir(), 'tidyin-dev-diagnostics');
const maxBytes = 12_000_000;
let receiving = false;
const receiveInteraction = createInteractionReceiver(directory);

config.server.enhanceMiddleware = (middleware, server) => {
  const next = enhance ? enhance(middleware, server) : middleware;
  return (req, res, fallback) => {
    if (req.url === '/__tidyin/interaction-trace') return receiveInteraction(req, res);
    if (req.url !== '/__tidyin/diagnostics') return next(req, res, fallback);
    if (req.method !== 'POST' || req.headers['content-type'] !== 'application/x-ndjson') {
      res.writeHead(405).end();
      return;
    }
    if (receiving) { res.writeHead(429).end(); return; }
    receiving = true;
    void (async () => {
      const chunks = [];
      let bytes = 0;
      req.setTimeout(10_000, () => req.destroy());
      for await (const chunk of req) {
        bytes += chunk.length;
        if (bytes > maxBytes) { res.writeHead(413).end(); return; }
        chunks.push(chunk);
      }
      if (!bytes) { res.writeHead(400).end(); return; }
      await mkdir(directory, { recursive: true });
      const target = join(directory, 'latest.jsonl');
      const temporary = join(directory, 'latest.tmp');
      await writeFile(temporary, Buffer.concat(chunks));
      await rename(temporary, target);
      console.info(`[tidyin] 診断ログ受信 ${bytes} バイト ${target}`);
      res.writeHead(204).end();
    })().catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    }).finally(() => { receiving = false; });
  };
};

module.exports = config;
