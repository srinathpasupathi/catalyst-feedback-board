'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { startBoard, newVisitor } = require('./helpers');
const { TABLES } = require('../dev/tables');
const LIMITS = require('../functions/board_api/limits.json');

const isInsert = (table) => (c) => c.method === 'POST' && c.path === `/table/${table}/row`;
// Holds back every matching call until `count` of them are waiting.
function holdBack(fake, matches, count) {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let waiting = 0;
  fake.intercept = async (c) => { if (matches(c)) { if (++waiting >= count) release(); await gate; } };
}

test('add, list, vote, take the vote back', async (t) => {
  const app = await startBoard(t);
  const visitor = newVisitor();
  const { status, body: { id } } = await app.add({ title: 'Dark mode', details: 'For the\nevening' });
  assert.equal(status, 201);
  assert.deepEqual((await app.vote(id, visitor)).body, { voted: true, votes: 1 });
  assert.deepEqual((await app.vote(id, newVisitor())).body, { voted: true, votes: 2 });
  assert.deepEqual(await app.list(visitor), [{ id, title: 'Dark mode', details: 'For the\nevening', state: 'open', createdAt: app.clock, votes: 2, voted: true }]);
  assert.equal((await app.list())[0].voted, false);
  assert.deepEqual((await app.unvote(id, visitor)).body, { voted: false, votes: 1 });
  assert.deepEqual((await app.unvote(id, visitor)).body, { voted: false, votes: 1 }, 'twice is fine, and other votes stay');
  assert.equal((await app.vote(id, visitor)).body.votes, 2);
});

test('one visitor has one vote on an idea, also with 20 requests at once', async (t) => {
  const app = await startBoard(t);
  const { body: { id } } = await app.add();
  const { body: { id: other } } = await app.add();
  const visitor = newVisitor();
  holdBack(app.fake, isInsert('BoardVotes'), 20);
  const results = await Promise.all(Array.from({ length: 20 }, () => app.vote(id, visitor)));
  assert.ok(results.every((r) => r.status === 200 && r.body.votes === 1), JSON.stringify(results));
  assert.equal(app.fake.rows.BoardVotes.length, 1);
  assert.equal((await app.vote(id, visitor)).body.votes, 1);
  app.fake.intercept = async () => undefined;
  assert.equal((await app.vote(other, visitor)).body.votes, 1, 'another idea is another vote');
});

test('totals are right for many ideas and many votes', async (t) => {
  const app = await startBoard(t);
  const visitor = newVisitor();
  const rows = app.fake.rows;
  const hash = crypto.createHash('sha256').update(visitor).digest('hex');
  const expected = new Map();
  for (let i = 0; i < 120; i++) {
    const id = crypto.randomUUID();
    rows.BoardIdeas.push({ ROWID: String(i + 1), idea_id: id, author_hash: 'a', idea_title: `Idea ${i}`, idea_details: null, idea_state: 'open', created_ms: String(i) });
    expected.set(id, i % 7);
    for (let v = 0; v < i % 7; v++) rows.BoardVotes.push({ ROWID: String(1000 + i * 10 + v), vote_key: `${id}.${v}`, idea_id: id, visitor_hash: v === 1 ? hash : String(v), created_ms: '1' });
  }
  assert.ok(rows.BoardVotes.length > 300);
  const ideas = await app.list(visitor);
  assert.equal(ideas.length, 120);
  for (const { id, votes, voted } of ideas) assert.deepEqual([votes, voted], [expected.get(id), expected.get(id) > 1]);
  assert.equal(ideas[0].title, 'Idea 119', 'newest first');
});

test('a lost answer to a vote or to an idea does not count it twice', async (t) => {
  const app = await startBoard(t);
  for (const table of ['BoardIdeas', 'BoardVotes']) {
    let sent = 0;
    app.fake.intercept = async (c) => (isInsert(table)(c) && ++sent === 1 ? 'drop' : undefined);
    if (table === 'BoardIdeas') assert.equal((await app.add()).status, 200);
    else assert.deepEqual((await app.vote(app.fake.rows.BoardIdeas[0].idea_id, newVisitor())).body, { voted: true, votes: 1 });
    assert.ok(sent > 1, 'the SDK sent it again');
    assert.equal(app.fake.rows[table].length, 1);
  }
});

test('the same idea sent twice is saved once and uses one place', async (t) => {
  const app = await startBoard(t);
  const visitor = newVisitor();
  const id = crypto.randomUUID();
  assert.equal((await app.add({ id }, visitor)).status, 201);
  assert.equal((await app.add({ id }, visitor)).status, 200);
  assert.equal((await app.add({ id, title: 'Other' }, visitor)).status, 409);
  assert.equal((await app.add({ id })).status, 409, 'someone else cannot claim it');
  assert.equal(app.fake.rows.BoardIdeas.length, 1);
  assert.equal(app.fake.rows.BoardPlaces.length, 3);
});

test('new ideas wait for a moderator, unless NEW_IDEAS says open', async (t) => {
  for (const newIdeas of ['pending', '', 'Open']) {
    const app = await startBoard(t, { newIdeas });
    const { body: { id, state } } = await app.add();
    assert.equal(state, 'pending');
    assert.deepEqual(await app.list(), []);
    assert.equal((await app.vote(id, newVisitor())).status, 404);
  }
});

test('moderation: every state, and what the public can see and do in it', async (t) => {
  const app = await startBoard(t, { newIdeas: 'pending' });
  const { body: { id } } = await app.add();
  const { body } = await app.admin('GET', '/admin/ideas');
  assert.deepEqual(body, { page: 1, more: false, ideas: [{ id, title: 'Dark mode', details: 'Please', state: 'pending', createdAt: app.clock }] });
  for (const [state, listed, vote] of [['open', 1, 200], ['planned', 1, 200], ['done', 1, 409], ['hidden', 0, 404], ['pending', 0, 404], ['open', 1, 200]]) {
    assert.deepEqual((await app.admin('POST', `/admin/ideas/${id}`, { state })).body, { id, state });
    assert.equal((await app.list()).length, listed, state);
    assert.equal((await app.vote(id, newVisitor())).status, vote, state);
  }
  assert.equal((await app.list())[0].votes, 3, 'votes survive hiding');
  assert.equal((await app.admin('POST', `/admin/ideas/${id}`, { state: 'gone' })).status, 400);
  assert.equal((await app.admin('POST', `/admin/ideas/${crypto.randomUUID()}`, { state: 'open' })).status, 404);
  for (const query of ['state=x', 'page=0', 'page=-1', "state=open' OR '1'='1"]) assert.equal((await app.admin('GET', `/admin/ideas?${encodeURI(query)}`)).status, 400);
});

test('moderation pages do not repeat or skip an idea', async (t) => {
  const app = await startBoard(t);
  for (let i = 0; i < 130; i++) app.fake.rows.BoardIdeas.push({ ROWID: String(i + 1), idea_id: String(i), author_hash: 'a', idea_title: 'x', idea_details: null, idea_state: 'pending', created_ms: String(i) });
  const pages = [1, 2].map(async (page) => (await app.admin('GET', `/admin/ideas?page=${page}`)).body);
  const [one, two] = await Promise.all(pages);
  assert.deepEqual([one.more, two.more], [true, false]);
  assert.equal(new Set([...one.ideas, ...two.ideas].map((i) => i.id)).size, 130);
  assert.equal(one.ideas.length + two.ideas.length, 130);
});

test('admin routes need the key', async (t) => {
  const app = await startBoard(t, { newIdeas: 'pending' });
  const { body: { id } } = await app.add();
  const before = app.fake.calls.length;
  const routes = [['GET', '/admin/ideas'], ['POST', `/admin/ideas/${id}`, { state: 'open' }], ['POST', '/admin/cleanup', {}]];
  for (const [method, route, body] of routes) {
    for (const key of ['', 'wrong', app.env.ADMIN_KEY_HASH]) assert.equal((await app.call(method, route, body, { 'x-admin-key': key })).status, 401);
    assert.equal((await app.call(method, route, body)).status, 401);
  }
  process.env.ADMIN_KEY_HASH = 'replace-me';
  assert.equal((await app.admin('GET', '/admin/ideas')).status, 500, 'closed while it is not configured');
  assert.equal(app.fake.calls.length, before);
  assert.equal(app.fake.rows.BoardIdeas[0].idea_state, 'pending');
});

test('limits: ideas per visitor, per address and for the whole board', async (t) => {
  const app = await startBoard(t);
  const visitor = newVisitor();
  holdBack(app.fake, isInsert('BoardPlaces'), 8);
  const together = await Promise.all(Array.from({ length: 8 }, () => app.add({}, visitor)));
  assert.equal(together.filter((r) => r.status === 201).length, LIMITS.ideasPerVisitor, 'also when they arrive together');
  assert.ok(together.every((r) => [201, 429].includes(r.status)));
  app.fake.intercept = async () => undefined;

  const from = { 'x-forwarded-for': '198.51.100.7' };
  const statuses = [];
  for (let i = 0; i <= LIMITS.ideasPerAddress; i++) statuses.push((await app.add({}, newVisitor(), from)).status);
  assert.deepEqual(statuses, [...Array(LIMITS.ideasPerAddress).fill(201), 429]);

  while (app.fake.rows.BoardIdeas.length < LIMITS.ideasPerBoard) assert.equal((await app.add()).status, 201);
  assert.equal((await app.add()).status, 429);
  app.clock += 24 * 60 * 60 * 1000;
  assert.equal((await app.add({}, visitor, from)).status, 201, 'a new day');
});

test('limit: votes per address, and voting again does not use a place', async (t) => {
  const app = await startBoard(t);
  const { body: { id } } = await app.add();
  const from = { 'x-forwarded-for': '198.51.100.7' };
  const visitor = newVisitor();
  for (let i = 0; i < 5; i++) await app.vote(id, visitor, from);
  for (let i = 1; i < LIMITS.votesPerAddress; i++) assert.equal((await app.vote(id, newVisitor(), from)).status, 200);
  assert.equal((await app.vote(id, newVisitor(), from)).status, 429);
  assert.equal((await app.vote(id, newVisitor())).body.votes, LIMITS.votesPerAddress + 1, 'other addresses can still vote');
});

test('a made-up x-forwarded-for does not get around the limits per address', async (t) => {
  const app = await startBoard(t);
  // The caller sends a new first entry each time. The last one is what Catalyst adds.
  let n = 0;
  const forged = () => ({ 'x-forwarded-for': `192.0.2.${++n}, 203.0.113.200, 198.51.100.7` });
  const { body: { id } } = await app.add();
  for (let i = 0; i < LIMITS.ideasPerAddress; i++) assert.equal((await app.add({}, newVisitor(), forged())).status, 201);
  assert.equal((await app.add({}, newVisitor(), forged())).status, 429);
  for (let i = 0; i < LIMITS.votesPerAddress; i++) assert.equal((await app.vote(id, newVisitor(), forged())).status, 200);
  assert.equal((await app.vote(id, newVisitor(), forged())).status, 429);

  // 203.0.113.200 was only claimed, so the real caller with that address still has all places.
  assert.equal((await app.vote(id, newVisitor(), { 'x-forwarded-for': '203.0.113.200' })).status, 200);
});

test('one vote per visitor does not depend on the address', async (t) => {
  const app = await startBoard(t);
  const { body: { id } } = await app.add();
  const visitor = newVisitor();
  for (const from of ['198.51.100.7', '198.51.100.8', '192.0.2.1, 198.51.100.9', '']) {
    assert.deepEqual((await app.vote(id, visitor, { 'x-forwarded-for': from })).body, { voted: true, votes: 1 });
  }
  assert.equal(app.fake.rows.BoardVotes.length, 1);
});

test('without an address header the board works, and the log says which limits do not', async (t) => {
  const app = await startBoard(t);
  assert.equal((await app.add({}, newVisitor(), { 'x-forwarded-for': '' })).status, 201);
  assert.match(app.logged.join(), /No x-forwarded-for header/);
});

test('tables hold no address and no visitor id, and public answers hold no hash', async (t) => {
  const app = await startBoard(t);
  const visitor = newVisitor();
  const { body: { id } } = await app.add({}, visitor, { 'x-forwarded-for': '198.51.100.7' });
  await app.vote(id, visitor, { 'x-forwarded-for': '198.51.100.7' });
  const stored = JSON.stringify(app.fake.rows);
  for (const secret of [visitor, '198.51.100.7', ...['198.51.100.7', '2026-12-01 198.51.100.7'].map((s) => crypto.createHash('sha256').update(s).digest('hex'))]) assert.equal(stored.includes(secret), false);
  assert.doesNotMatch(JSON.stringify(await app.list(visitor)), /[0-9a-f]{64}/);
});

test('cleanup removes the places of earlier days only', async (t) => {
  const app = await startBoard(t);
  await app.add();
  app.clock += 24 * 60 * 60 * 1000;
  await app.add();
  assert.deepEqual((await app.admin('POST', '/admin/cleanup')).body, { deleted: 3, more: false });
  assert.equal(app.fake.rows.BoardPlaces.length, 3);
  assert.deepEqual((await app.admin('POST', '/admin/cleanup')).body, { deleted: 0, more: false });
  assert.equal(app.fake.rows.BoardIdeas.length, 2);
});

test('bad input', async (t) => {
  const app = await startBoard(t);
  for (const change of [{ id: 'x' }, { id: undefined }, { id: "' OR '1'='1" }, { title: '' }, { title: ' \n ' }, { title: 5 }, { title: 'x'.repeat(101) }, { details: 'x'.repeat(1001) }, { details: {} }]) {
    assert.equal((await app.add(change)).status, 400, JSON.stringify(change).slice(0, 60));
  }
  for (const visitor of ['', 'short', `${newVisitor()}x`, "' OR '1'='1"]) {
    assert.equal((await app.add({}, visitor)).status, 400);
    assert.equal((await app.vote(crypto.randomUUID(), visitor)).status, 400);
  }
  const visitor = newVisitor();
  assert.equal((await app.vote(crypto.randomUUID(), visitor)).status, 404);
  assert.equal((await app.vote('-'.repeat(36), visitor)).status, 404);
  assert.equal((await app.call('POST', '/ideas', '{oops')).status, 400);
  assert.equal((await app.call('POST', '/ideas', 'null')).status, 400);
  assert.equal((await app.add({ details: 'x'.repeat(20000) })).status, 413);
  const { body: { id } } = await app.add();
  assert.equal((await app.call('POST', `/ideas/${id}/vote`, 'a=1', { ...app.as(visitor), 'Content-Type': 'text/plain' })).status, 415);
  assert.equal((await app.call('DELETE', `/ideas/${id}`)).status, 404);
  assert.equal(app.fake.rows.BoardVotes.length, 0);
});

test('text comes back as it was typed, without invisible and reordering characters', async (t) => {
  const app = await startBoard(t);
  const title = `<img src=x onerror=alert(1)> "It's" & \u{1F389} ' OR '1'='1`;
  await app.add({ title, details: '<script>alert(1)</script>\r\n\n\n\nend' });
  await app.add({ title: 'a\u202Eb\u0000c\nd', details: undefined });
  const [second, first] = [...await app.list()].sort((a, b) => a.title.length - b.title.length);
  assert.equal(first.title, title);
  assert.equal(first.details, '<script>alert(1)</script>\n\nend');
  assert.equal(second.title, 'ab c d');
  assert.equal(second.details, '');
  const queries = app.fake.calls.filter((c) => c.path === '/query').map((c) => c.body.query).join('\n');
  assert.doesNotMatch(queries, /onerror| OR /, 'typed text never reaches a query');
});

test('the pages never build HTML from strings', () => {
  const client = path.join(__dirname, '../client');
  for (const file of fs.readdirSync(client)) {
    const source = fs.readFileSync(path.join(client, file), 'utf8').replace(/^\s*\/\/.*$/gm, '');
    if (file.endsWith('.js')) assert.doesNotMatch(source, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|createContextualFragment|setHTML|DOMParser|eval\(/, file);
    if (file.endsWith('.html')) {
      assert.match(source, /Content-Security-Policy" content="default-src 'self'/, file);
      assert.doesNotMatch(source, /<script(?![^>]*\bsrc=)|\son\w+=|unsafe-inline/, file);
    }
  }
});

for (const [table, column] of [['BoardIdeas', 'idea_id'], ['BoardVotes', 'vote_key'], ['BoardPlaces', 'place_key']]) {
  test(`nothing is saved while ${table}.${column} is not unique`, async (t) => {
    const tables = structuredClone(TABLES);
    tables[table][column].unique = false;
    const app = await startBoard(t, { tables });
    assert.equal((await app.add()).status, 500);
    const id = crypto.randomUUID();
    app.fake.rows.BoardIdeas.push({ ROWID: '1', idea_id: id, author_hash: 'a', idea_title: 'x', idea_details: null, idea_state: 'open', created_ms: '1' });
    assert.equal((await app.vote(id, newVisitor())).status, 500);
    assert.match(app.logged.join(), new RegExp(`${table}\\.${column} must exist and have "Is Unique" ticked`));
    assert.equal(app.fake.rows.BoardVotes.length + app.fake.rows.BoardPlaces.length, 0);
  });
}

test('errors of the SDK are not shown to visitors, and only code and message are logged', async (t) => {
  const app = await startBoard(t);
  app.fake.intercept = async () => ({ status: 500, code: 'INTERNAL_SERVER_ERROR' });
  const { status, body } = await app.call('GET', '/ideas');
  assert.equal(status, 500);
  assert.doesNotMatch(JSON.stringify(body), /INTERNAL|Injected/);
  assert.deepEqual(app.logged, ['board_api failed: INTERNAL_SERVER_ERROR Injected failure']);
});

test('every SDK call uses an explicit scope and its own app', () => {
  const source = fs.readFileSync(path.join(__dirname, '../functions/board_api/store.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '');
  assert.deepEqual([...source.matchAll(/new Datastore\(([^)]*)\)/g)].map((m) => m[1]), ['app']);
  assert.deepEqual([...source.matchAll(/zcAuth\.init\(([^)]*)\)/g)].map((m) => m[1]), ["req, { scope: 'admin' }"]);
});
