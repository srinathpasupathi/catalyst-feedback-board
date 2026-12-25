import { api, element, notice, LABELS } from './common.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
let ideas = [];
let draft = null; // The idea being sent, kept so that a repeat uses the same id.

function visitorId() {
  const isId = (value) => /^[A-Za-z0-9_-]{43}$/.test(value || '');
  let id;
  try { id = localStorage.getItem('visitor'); } catch { /* storage is blocked */ }
  if (isId(id)) return id;
  id = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  // Without storage the id lasts until the page is closed.
  try { localStorage.setItem('visitor', id); } catch { /* storage is blocked */ }
  return id;
}
const headers = { 'x-visitor-id': visitorId() };

function card(idea) {
  const open = idea.state !== 'done';
  const button = element('button', { type: 'button', className: 'vote', disabled: !open && !idea.voted },
    element('strong', { text: idea.votes }), element('span', { text: idea.voted ? 'Voted' : 'Vote' }));
  button.setAttribute('aria-pressed', idea.voted);
  button.setAttribute('aria-label', `Vote for "${idea.title}", ${idea.votes} so far`);
  button.dataset.id = idea.id;
  button.onclick = async () => {
    button.disabled = true;
    try {
      Object.assign(idea, await api(`/ideas/${idea.id}/${idea.voted ? 'unvote' : 'vote'}`, { method: 'POST', body: {}, headers }));
      notice('');
    } catch (err) {
      notice(err.message, true);
    }
    // Only this card changes, so nothing jumps away under the finger.
    const fresh = card(idea);
    item.replaceWith(fresh);
    fresh.querySelector('.vote').focus();
  };
  const text = element('div', { className: 'text' }, element('h2', { text: idea.title, dir: 'auto' }));
  if (idea.details) text.append(element('p', { text: idea.details, dir: 'auto', className: 'details' }));
  if (idea.state !== 'open') text.append(element('span', { text: LABELS[idea.state], className: 'state' }));
  const item = element('li', {}, button, text);
  return item;
}

function render() {
  const byVotes = $('sort').value === 'votes';
  const sorted = [...ideas].sort((a, b) => (byVotes && b.votes - a.votes) || b.createdAt - a.createdAt);
  $('ideas').replaceChildren(...(sorted.length ? sorted.map(card) : [element('li', { text: 'No ideas yet. Yours could be the first.' })]));
}

async function load() {
  ({ ideas } = await api('/ideas', { headers }));
  render();
}

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  const { title, details } = Object.fromEntries(new FormData(form));
  const wanted = JSON.stringify([title, details]);
  // The same text again means that the last try got no clear answer. The same id makes the server save it once.
  if (!draft || draft.wanted !== wanted) draft = { wanted, id: crypto.randomUUID() };
  button.disabled = true;
  try {
    const idea = await api('/ideas', { method: 'POST', body: { id: draft.id, title, details }, headers });
    draft = null;
    form.reset();
    $('add').open = false;
    if (idea.state === 'pending') {
      notice('Thank you. Your idea appears here once we have looked at it.');
    } else {
      notice('Thank you. Your idea is on the board.');
      await load();
    }
  } catch (err) {
    notice(err.message, true);
  } finally {
    button.disabled = false;
  }
});

$('sort').addEventListener('change', render);
load().catch((err) => notice(err.message, true));
