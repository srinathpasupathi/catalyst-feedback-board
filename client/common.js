const API = '/server/board_api';

export async function api(path, { method = 'GET', body, headers } = {}) {
  const response = await fetch(API + path, {
    method, headers: { ...(body && { 'Content-Type': 'application/json' }), ...headers }, body: body && JSON.stringify(body),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(data.message || 'The server is busy. Please try again.'), { status: response.status, code: data.error });
  return data;
}

// Makes an element. Text from visitors only ever goes through textContent, never through innerHTML,
// so a title like <img onerror=...> shows up as exactly that text.
export function element(tag, { text, ...properties } = {}, ...children) {
  const node = Object.assign(document.createElement(tag), properties);
  if (text !== undefined) node.textContent = text;
  node.append(...children);
  return node;
}

export function notice(message, isBad = false) {
  const box = document.getElementById('notice');
  box.textContent = message;
  box.classList.toggle('bad', isBad);
}

export const LABELS = { pending: 'Waiting', open: 'Open', planned: 'Planned', done: 'Done', hidden: 'Hidden' };
