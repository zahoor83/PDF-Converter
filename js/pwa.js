// Installing to the home screen, and the offline service worker.
import { $, dialog, h, toast } from './ui.js';

let promptEvent = null;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

function refresh() {
  for (const el of document.querySelectorAll('[data-install]')) el.hidden = standalone();
}

function steps() {
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) {
    return ['Open this page in Safari.', 'Tap the Share button (the square with an arrow).', 'Choose “Add to Home Screen”, then tap Add.'];
  }
  if (/Android/.test(ua)) {
    return ['Open this page in Chrome.', 'Tap the menu (three dots) at the top right.', 'Choose “Install app” or “Add to Home screen”.'];
  }
  return ['Open this page in Chrome or Edge.', 'Click the install icon at the right end of the address bar.', 'Confirm with Install. On a phone, open the same address and tap Install app.'];
}

async function install() {
  if (promptEvent) {
    const event = promptEvent;
    promptEvent = null; // each event can be used once
    event.prompt();
    await event.userChoice;
    return;
  }
  dialog('Install ZaK PDF',
    h('p', {}, 'Your browser asks you to add the app yourself. It takes three steps:'),
    h('ol.steps', {}, steps().map((step) => h('li', {}, step))));
}

export function initPwa() {
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    promptEvent = event;
  });
  addEventListener('appinstalled', () => {
    promptEvent = null;
    toast('ZaK PDF is installed. Open it from your home screen.');
    for (const el of document.querySelectorAll('[data-install]')) el.hidden = true;
    navigator.serviceWorker?.ready.then((reg) => reg.active?.postMessage('cache-all'));
  });
  document.addEventListener('click', (event) => event.target.closest('[data-install]') && install());
  matchMedia('(display-mode: standalone)').addEventListener?.('change', refresh);
  refresh();

  const status = () => { $('#offline').hidden = navigator.onLine; };
  addEventListener('online', status);
  addEventListener('offline', status);
  status();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').then(
      async () => {
        // An installed app stores every tool so that it works with no connection.
        if (standalone()) (await navigator.serviceWorker.ready).active?.postMessage('cache-all');
      },
      (error) => console.warn('Offline mode is unavailable:', error),
    );
  }
}

export const refreshInstall = refresh;
