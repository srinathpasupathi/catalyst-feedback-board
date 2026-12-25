'use strict';
// Starts a fake Catalyst and the real API handler with the real @zcatalyst packages.
const http = require('node:http');
const crypto = require('node:crypto');
const { startFakeCatalyst, CATALYST_HEADERS } = require('../dev/fake-catalyst');
const { TABLES } = require('../dev/tables');
const { newKeys } = require('../scripts/new-keys');

const newVisitor = () => crypto.randomBytes(32).toString('base64url');

async function startBoard(t, { tables = structuredClone(TABLES), newIdeas = 'open' } = {}) {
  const { env, adminKey } = newKeys();
  Object.assign(process.env, env, { NEW_IDEAS: newIdeas });
  const fake = await startFakeCatalyst(tables);
  const logged = [];
  // The store remembers that it checked the columns, so load it again for each board.
  delete require.cache[require.resolve('../functions/board_api/store')];
  const { openStore } = require('../functions/board_api/store');
  const { createHandler } = require('../functions/board_api/api');
  const app = { fake, logged, env, adminKey, clock: Date.parse('2026-12-01T10:00:00Z') };
  const handler = createHandler({ openStore, now: () => app.clock, log: { error: (line) => logged.push(line) } });
  const server = http.createServer((req, res) => { Object.assign(req.headers, CATALYST_HEADERS); handler(req, res); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => { server.closeAllConnections(); server.close(); await fake.stop(); });

  let addresses = 0;
  app.call = async (method, path, body, headers = {}) => {
    const response = await fetch(base + path, {
      method,
      // A new address for each call, unless a test asks for a fixed one.
      headers: { 'x-forwarded-for': `203.0.113.${++addresses}`, ...(body !== undefined && { 'Content-Type': 'application/json' }), ...headers },
      body: typeof body === 'string' ? body : body && JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  app.as = (visitor, extra) => ({ 'x-visitor-id': visitor, ...extra });
  app.admin = (method, path, body) => app.call(method, path, body, { 'x-admin-key': adminKey });
  app.add = (change, visitor = newVisitor(), extra) => app.call('POST', '/ideas', { id: crypto.randomUUID(), title: 'Dark mode', details: 'Please', ...change }, app.as(visitor, extra));
  app.vote = (id, visitor, extra) => app.call('POST', `/ideas/${id}/vote`, {}, app.as(visitor, extra));
  app.unvote = (id, visitor) => app.call('POST', `/ideas/${id}/unvote`, {}, app.as(visitor));
  app.list = async (visitor) => (await app.call('GET', '/ideas', undefined, visitor ? app.as(visitor) : {})).body.ideas;
  return app;
}

module.exports = { startBoard, newVisitor };
