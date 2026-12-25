'use strict';
// Routes, body parsing, the admin key and error answers.
const crypto = require('node:crypto');
const { createBoard } = require('./board');
const { HttpError } = require('./errors');

const MAX_BODY_BYTES = 16 * 1024;

function createHandler({ openStore, now = Date.now, log = console }) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, 'http://local');
      const route = `${req.method} ${url.pathname.replace(/\/+$/, '')}`;
      const board = async () => createBoard({ store: await openStore(req), now, log, caller: caller(req), newIdeas: process.env.NEW_IDEAS });

      if (route === 'GET /ideas') return send(res, 200, { ideas: await (await board()).list() });
      if (route === 'POST /ideas') {
        const body = await readJson(req);
        const { created, idea } = await (await board()).add(body);
        return send(res, created ? 201 : 200, idea);
      }
      const [, id, action] = /^POST \/ideas\/([0-9a-f-]{36})\/(vote|unvote)$/.exec(route) || [];
      if (id) {
        await readJson(req); // Nothing in it. It makes sure that a form on another site cannot vote for a visitor.
        return send(res, 200, await (await board())[action](id));
      }

      if (/^\w+ \/admin\//.test(route)) {
        requireAdmin(req);
        if (route === 'GET /admin/ideas') return send(res, 200, await (await board()).listForAdmin(Object.fromEntries(url.searchParams)));
        if (route === 'POST /admin/cleanup') return send(res, 200, await (await board()).cleanUp());
        const [, adminId] = /^POST \/admin\/ideas\/([0-9a-f-]{36})$/.exec(route) || [];
        if (adminId) {
          const body = await readJson(req);
          return send(res, 200, await (await board()).moderate(adminId, body));
        }
      }
      throw new HttpError(404, 'not_found', 'No such route');
    } catch (err) {
      if (err instanceof HttpError) return send(res, err.status, { error: err.code, message: err.message });
      // SDK errors can carry request headers with tokens, so log these two fields only.
      log.error(`board_api failed: ${err?.code || ''} ${err?.message || ''}`);
      return send(res, 500, { error: 'server_error', message: 'Something went wrong. It is safe to try again.' });
    }
  };
}

const caller = (req) => ({
  visitor: req.headers['x-visitor-id'],
  // Catalyst keeps what the caller sent and adds an address at the end.
  // So only the last entry counts: anyone can make up the ones before it.
  address: String(req.headers['x-forwarded-for'] || '').split(',').at(-1).trim().slice(0, 100),
});

function requireAdmin(req) {
  const expected = process.env.ADMIN_KEY_HASH || '';
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error('ADMIN_KEY_HASH is not set to a SHA-256 hash, so all admin routes are closed');
  const given = crypto.createHash('sha256').update(String(req.headers['x-admin-key'] || '')).digest();
  if (!crypto.timingSafeEqual(given, Buffer.from(expected, 'hex'))) throw new HttpError(401, 'unauthorized', 'Wrong or missing admin key');
}

async function readJson(req) {
  // A page on another site cannot send this content type without a CORS preflight, which is not answered.
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw new HttpError(415, 'not_json', 'Send Content-Type: application/json');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new HttpError(413, 'too_large', 'Body is too large');
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new HttpError(400, 'invalid_input', 'Body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'invalid_input', 'Body must be a JSON object');
  return body;
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
  res.end(JSON.stringify(body));
}

module.exports = { createHandler };
