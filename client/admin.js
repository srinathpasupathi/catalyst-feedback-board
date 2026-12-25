import { api, element, notice, LABELS } from './common.js';

const $ = (id) => document.getElementById(id);
const form = $('form');
form.elements.state.append(...Object.entries(LABELS).map(([value, label]) => new Option(label, value)));

// The key stays in the form field. It is not saved, so it is gone when the tab is closed.
const headers = () => ({ 'x-admin-key': form.elements.key.value.trim() });

function card(idea) {
  const buttons = element('div', { className: 'actions' }, ...Object.keys(LABELS).filter((state) => state !== idea.state).map((state) => {
    const button = element('button', { type: 'button', className: 'plain', text: { pending: 'Back to waiting', open: 'Show as open', planned: 'Planned', done: 'Done', hidden: 'Hide' }[state] });
    button.onclick = async () => {
      for (const b of buttons.children) b.disabled = true;
      try {
        await api(`/admin/ideas/${idea.id}`, { method: 'POST', body: { state }, headers: headers() });
        item.replaceChildren(element('p', { text: `${LABELS[state]}: ${idea.title}`, dir: 'auto' }));
      } catch (err) {
        notice(err.message, true);
        for (const b of buttons.children) b.disabled = false;
      }
    };
    return button;
  }));
  const item = element('li', {}, element('div', { className: 'text' },
    element('h2', { text: idea.title, dir: 'auto' }),
    element('p', { text: idea.details, dir: 'auto', className: 'details' }),
    element('p', { text: new Date(idea.createdAt).toLocaleString(), className: 'hint' }), buttons));
  return item;
}

async function show(state, page) {
  $('more').hidden = true;
  try {
    const { ideas, more } = await api(`/admin/ideas?${new URLSearchParams({ state, page })}`, { headers: headers() });
    notice(ideas.length ? '' : 'Nothing here.');
    $('ideas').replaceChildren(...ideas.map(card));
    $('more').hidden = !more;
    $('more').onclick = () => show(state, page + 1);
  } catch (err) {
    $('ideas').replaceChildren();
    notice(err.message, true);
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  show(form.elements.state.value, 1);
});
