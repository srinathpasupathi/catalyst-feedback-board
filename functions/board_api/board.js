'use strict';
// The rules of the board. No SDK calls in here. `store` is what store.js returns.
const crypto = require('node:crypto');
const { HttpError } = require('./errors');
const LIMITS = require('./limits.json'); // per day, in UTC

const PUBLIC_STATES = ['open', 'planned', 'done'];
const VOTING_STATES = ['open', 'planned'];
const STATES = ['pending', ...PUBLIC_STATES, 'hidden'];
const ADMIN_PAGE = 100;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const bad = (message) => new HttpError(400, 'invalid_input', message);
const notFound = () => new HttpError(404, 'not_found', 'No such idea');

// Text is stored as it was typed and is NOT made safe for HTML here. Pages must show it as text (textContent).
// Only characters that are invisible or that can reorder the text around them are removed.
function parseText(value, name, max, { required = true, lines = false } = {}) {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string') throw bad(`${name} is required`);
  const clean = value.normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '')
    .replace(lines ? /[^\P{Cc}\n]/gu : /\p{Cc}/gu, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (required && !clean) throw bad(`${name} is required`);
  if (clean.length > max) throw bad(`${name} can have at most ${max} characters`);
  return clean;
}

function createBoard({ store, now, log, caller, newIdeas }) {
  const today = () => new Date(now()).toISOString().slice(0, 10);

  // The visitor id is a random value that the page made and keeps. Only its hash is stored, so someone who
  // reads the tables cannot vote as that visitor.
  function visitorHash() {
    if (typeof caller.visitor !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(caller.visitor)) {
      throw bad('x-visitor-id must be 32 random bytes in base64url');
    }
    return crypto.createHash('sha256').update(caller.visitor).digest('hex');
  }

  // Changes every day and cannot be turned back into an address without the secret.
  function addressHash() {
    const secret = process.env.ADDRESS_SECRET || '';
    if (!/^[0-9a-f]{64}$/.test(secret)) throw new Error('ADDRESS_SECRET must be 64 hex characters');
    if (!caller.address) {
      log.error('No x-forwarded-for header, so the limits per network address do not work');
      return null;
    }
    return crypto.createHmac('sha256', secret).update(`${today()} ${caller.address}`).digest('hex');
  }

  // Each allowed action of a day is one numbered row with a unique key, so requests that arrive together
  // cannot share a place. An insert that the SDK repeated can use two places: too strict, never too loose.
  async function takePlace(what, who, limit) {
    const scope = `${what}.${today()}.${who}`;
    for (let n = await store.countPlaces(scope) + 1; n <= limit; n++) {
      if (await store.insertPlace({ key: `${scope}.${n}`, scope, day: today() })) return;
    }
    throw new HttpError(429, 'limit_reached', 'That is enough for today. Please come back tomorrow.');
  }

  async function votable(id) {
    const idea = UUID.test(id) && await store.findIdea(id);
    if (!idea || !PUBLIC_STATES.includes(idea.state)) throw notFound();
    return idea;
  }

  return {
    async list() {
      const visitor = caller.visitor === undefined ? null : visitorHash();
      const ideas = await store.listIdeas(PUBLIC_STATES);
      const { totals, mine } = await store.countVotes(ideas.map((idea) => idea.id), visitor);
      return ideas.map(({ id, title, details, state, createdAt }) => ({
        id, title, details, state, createdAt, votes: totals.get(id) || 0, voted: mine.has(id),
      }));
    },

    // The page picks the id, so that sending the same idea twice after a broken connection saves it once.
    async add({ id, title, details }) {
      if (typeof id !== 'string' || !UUID.test(id)) throw bad('id must be a UUID in lower case');
      const idea = {
        id, author: visitorHash(), title: parseText(title, 'title', 100),
        details: parseText(details, 'details', 1000, { required: false, lines: true }),
        state: newIdeas === 'open' ? 'open' : 'pending', createdAt: now(),
      };
      const earlier = await store.findIdea(id);
      if (earlier) return repeated(earlier, idea);

      await store.assertUniqueColumns();
      const address = addressHash();
      await takePlace('idea-visitor', idea.author, LIMITS.ideasPerVisitor);
      if (address) await takePlace('idea-address', address, LIMITS.ideasPerAddress);
      await takePlace('idea-board', 'all', LIMITS.ideasPerBoard);
      if (await store.insertIdea(idea)) return { created: true, idea: { id, state: idea.state } };
      const existing = await store.findIdea(id);
      if (!existing) throw new Error('The idea is a duplicate but cannot be found');
      return repeated(existing, idea);
    },

    async vote(id) {
      const visitor = visitorHash();
      const idea = await votable(id);
      if (!VOTING_STATES.includes(idea.state)) throw new HttpError(409, 'voting_closed', 'Voting on this idea is closed');
      if (!await store.findVote(id, visitor)) {
        await store.assertUniqueColumns();
        const address = addressHash();
        if (address) await takePlace('vote-address', address, LIMITS.votesPerAddress);
        // vote_key is unique, so however many requests get here together, one row is the result.
        await store.insertVote({ id, visitor, now: now() });
      }
      return { voted: true, votes: await store.countVotesFor(id) };
    },

    async unvote(id) {
      const visitor = visitorHash();
      await votable(id);
      const rowId = await store.findVote(id, visitor);
      if (rowId) await store.deleteVote(rowId);
      return { voted: false, votes: await store.countVotesFor(id) };
    },

    async listForAdmin({ state = 'pending', page = '1' }) {
      if (!STATES.includes(state)) throw bad(`state must be one of ${STATES.join(', ')}`);
      if (!/^[1-9]\d{0,4}$/.test(page)) throw bad('page must be a positive whole number');
      const ideas = await store.listIdeasByState(state, (Number(page) - 1) * ADMIN_PAGE + 1, ADMIN_PAGE);
      return { page: Number(page), more: ideas.length === ADMIN_PAGE, ideas: ideas.map(({ id, title, details, createdAt }) => ({ id, title, details, state, createdAt })) };
    },

    async moderate(id, { state }) {
      if (!STATES.includes(state)) throw bad(`state must be one of ${STATES.join(', ')}`);
      const idea = UUID.test(id) && await store.findIdea(id);
      if (!idea) throw notFound();
      // Two moderators at once: the later one wins. That does no harm.
      await store.setState(idea.rowId, state);
      return { id, state };
    },

    cleanUp: () => store.deletePlacesBefore(today()),
  };
}

function repeated(existing, idea) {
  if (existing.author !== idea.author || existing.title !== idea.title || existing.details !== idea.details) {
    throw new HttpError(409, 'id_used', 'This id belongs to another idea. Choose a new id.');
  }
  return { created: false, idea: { id: existing.id, state: existing.state } };
}

module.exports = { createBoard };
