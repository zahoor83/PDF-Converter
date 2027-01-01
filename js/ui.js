import { icon } from './icons.js';
import { safeFilename } from './core/util.js';

export const $ = (selector, root = document) => root.querySelector(selector);

/** h('button.primary', { onclick }, child, …). Strings are always inserted as text. */
export function h(spec, props = {}, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'html') el.innerHTML = value; // only used with our own icon markup
    else if (key.startsWith('on')) el.addEventListener(key.slice(2), value);
    else if (key in el && !key.includes('-') && !['list', 'form'].includes(key)) el[key] = value;
    else el.setAttribute(key, value === true ? '' : value);
  }
  el.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return el;
}

export const iconButton = (name, label, onclick, extra = {}) =>
  h('button.icon-button', { type: 'button', title: label, 'aria-label': label, onclick, html: icon(name), ...extra });

let toastTimer;
export function toast(message, kind = 'info') {
  const el = $('#toast');
  el.textContent = message;
  el.dataset.kind = kind;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), kind === 'error' ? 7000 : 3500);
}

export function dialog(title, ...content) {
  const el = h('dialog.dialog', { 'aria-label': title },
    h('div.dialog-head', {}, h('h2', {}, title), iconButton('close', 'Close', () => el.close())),
    ...content);
  el.addEventListener('close', () => el.remove());
  el.addEventListener('click', (event) => event.target === el && el.close());
  document.body.append(el);
  el.showModal();
  return el;
}

export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = h('a', { href: url, download: safeFilename(name) });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export const canShare = (files) => {
  try {
    return matchMedia('(pointer: coarse)').matches && Boolean(navigator.canShare?.({ files }));
  } catch {
    return false;
  }
};

export const store = {
  get(key, fallback) {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? fallback;
    } catch {
      return fallback;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch { /* private mode or full storage: the app works without it */ }
  },
};
