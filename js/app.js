import { GROUPS, TOOLS, toolById } from './tools.js';
import { icon } from './icons.js';
import { extOf } from './core/util.js';
import { $, h, iconButton, store, toast } from './ui.js';
import { binPage, favouritesPage, filesPage, recentLists, recentPage } from './files-page.js';
import { initPwa, refreshInstall } from './pwa.js';
import { openTool } from './workspace.js';

const main = $('#main');
let leave = null; // cleans up the tool that is open

/* ---------- Frame ---------- */

const navLink = (href, name, label) =>
  h('a.nav-link', { href, html: icon(name), 'data-route': href }, label);

const PLACES = [
  { href: '#/files', icon: 'folder', title: 'My files', description: 'Import files and keep them in folders.' },
  { href: '#/bin', icon: 'trash', title: 'Recycle bin', description: 'Bring back files you deleted.' },
];
$('#nav').append(
  navLink('#/', 'home', 'Dashboard'),
  navLink('#/recent', 'recent', 'Recent'),
  navLink('#/favourites', 'star', 'Favourites'),
  ...GROUPS.flatMap((group) => [
    h('p.nav-group', {}, group),
    ...(group === 'Manage' ? PLACES.map((place) => navLink(place.href, place.icon, place.title)) : []),
    ...TOOLS.filter((tool) => tool.group === group).map((tool) => navLink(`#/${tool.id}`, tool.icon, tool.title)),
  ]),
);
$('#tabbar').append(...[['#/', 'home', 'Home', '#c8171e'], ['#/recent', 'recent', 'Recent', '#2f62b5'], ['#/favourites', 'star', 'Favourite', '#a06a08'], ['#/tools', 'tools', 'Tools', '#24805e']]
  .map(([href, name, label, hue]) => h('a.tab', { href, 'data-route': href, style: `--hue:${hue}` }, h('span.medal', { html: icon(name) }), h('span', {}, label))));
$('#install-side').innerHTML = `${icon('install')}Install app`;
$('#theme').innerHTML = `${icon('theme')}<span></span>`;
$('#menu').innerHTML = icon('menu');

const labelTheme = () => {
  $('#theme span').textContent = document.documentElement.dataset.theme === 'dark' ? 'Light theme' : 'Dark theme';
};
labelTheme();
$('#theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  try { localStorage.setItem('zakpdf-theme', next); } catch { /* not saved */ }
  labelTheme();
});

function setMenu(open) {
  $('#sidebar').classList.toggle('open', open);
  $('#scrim').hidden = !open;
  $('#menu').setAttribute('aria-expanded', String(open));
  if (open) $('#nav a').focus();
}
$('#menu').addEventListener('click', () => setMenu(true));
$('#scrim').addEventListener('click', () => setMenu(false));
addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('#sidebar').classList.contains('open')) {
    setMenu(false);
    $('#menu').focus();
  }
});

// A file dropped beside a drop area must not replace the app with the file.
for (const type of ['dragover', 'drop']) addEventListener(type, (event) => event.preventDefault());

/* ---------- Dashboard ---------- */

let handover = null;

function routeFiles(files) {
  const exts = new Set(files.map((file) => extOf(file.name)));
  const fits = (tool) => [...exts].every((ext) => tool.accept.includes(ext));
  const pdfs = [...exts].every((ext) => ext === 'pdf');
  const tool = pdfs ? toolById(files.length > 1 ? 'merge' : 'sign') : TOOLS.find(fits);
  if (!tool) {
    toast(exts.has('doc') ? 'Old .doc files are not supported. Save the file as .docx first.' : 'These files do not fit one tool together. Add one kind of file at a time.', 'error');
    return;
  }
  handover = files;
  location.hash = `#/${tool.id}`;
}

function quickDrop() {
  const input = h('input', { type: 'file', multiple: true, hidden: true, id: 'quick-input', onchange: () => input.files.length && routeFiles([...input.files]) });
  const area = h('button.quick', {
    type: 'button',
    html: icon('upload'),
    onclick: () => input.click(),
    ondragover: () => area.classList.add('over'),
    ondragleave: () => area.classList.remove('over'),
    ondrop: (event) => {
      area.classList.remove('over');
      if (event.dataTransfer.files.length) routeFiles([...event.dataTransfer.files]);
    },
  }, h('strong', {}, 'Open a file'), h('span', {}, 'Drop it here and the right tool opens'));
  return h('div', {}, area, input);
}

// Deep classic colours; white text reads clearly on every one of them.
const COLOURS = ['#b3202a', '#234a8a', '#1d6b4f', '#6d3a86', '#a84a12', '#146a78', '#a02c62', '#4a44a0', '#75590f', '#44546a'];
const ORDER = [...PLACES.map((place) => place.href), ...TOOLS.map((tool) => `#/${tool.id}`), '#/tools'];

/** A colour that always belongs to the same tool, and a start time so that neighbours do not move together. */
const look = (href) => {
  const i = ORDER.indexOf(href);
  return `--hue:${COLOURS[i % COLOURS.length]};--start:${-((i * 1.7) % 5).toFixed(1)}s`;
};

const favourites = () => store.get('zakpdf-favourites', []).map(toolById).filter(Boolean);

/** A tool card with its star. onStar runs after the favourites change. */
function card(tool, onStar) {
  const starred = favourites().includes(tool);
  const star = iconButton(starred ? 'starred' : 'star', starred ? `Remove ${tool.title} from Favourites` : `Add ${tool.title} to Favourites`, () => {
    const on = !favourites().includes(tool);
    store.set('zakpdf-favourites', on ? [...favourites().map((t) => t.id), tool.id] : favourites().filter((t) => t !== tool).map((t) => t.id));
    toast(on ? `${tool.title} added to Favourites.` : `${tool.title} removed from Favourites.`);
    const next = card(tool, onStar);
    star.parentElement.replaceWith(next);
    next.querySelector('button').focus();
    onStar?.();
  }, { 'aria-pressed': String(starred) });
  return h('div.card-wrap', { style: look(`#/${tool.id}`) }, h('a.card', { href: `#/${tool.id}`, html: icon(tool.icon) }, h('h3', {}, tool.title), h('p', {}, tool.description)), star);
}

const placeCard = (place) => h('div.card-wrap', { style: look(place.href) }, h('a.card', { href: place.href, html: icon(place.icon) }, h('h3', {}, place.title), h('p', {}, place.description)));

const toolGroups = (onStar) => GROUPS.map((group) =>
  h('section.tool-group', {}, h('h2.group-title', {}, group), h('div.cards', {},
    group === 'Manage' ? PLACES.map(placeCard) : null,
    TOOLS.filter((tool) => tool.group === group).map((tool) => card(tool, onStar)))));

function toolsPage(root) {
  const none = h('p.panel.muted', { hidden: true }, 'No tool matches that. Try a shorter word.');
  const search = h('input', { type: 'search', id: 'tool-search', placeholder: 'Find a tool', 'aria-label': 'Find a tool', autocomplete: 'off', oninput: () => {
    const words = search.value.toLowerCase().split(/\s+/).filter(Boolean);
    let any = false;
    for (const group of root.querySelectorAll('.tool-group')) {
      let some = false;
      for (const item of group.querySelectorAll('.card-wrap')) {
        item.hidden = !words.every((word) => item.textContent.toLowerCase().includes(word));
        some ||= !item.hidden;
      }
      group.hidden = !some;
      any ||= some;
    }
    none.hidden = any;
  } });
  root.replaceChildren(h('div.tool-head', {}, h('h1', {}, 'Tools')), h('div.field', {}, search), ...toolGroups(), none);
}

const POPULAR = ['images', 'merge', 'edit-text', 'sign', 'compress', 'annotate'];

/** The phone home screen shows round shortcuts; larger screens show every card. */
function dashboard(root) {
  let gone = false;
  // Only a few tiles show at once, so each takes the next colour and no two neighbours match.
  const tile = (href, name, title, i) => h('a.tile', { href, style: look(ORDER[i]), html: icon(name) }, h('span', {}, title));
  const tiles = h('section.home-tiles');
  const drawTiles = () => {
    const starred = favourites();
    const shown = starred.length ? starred.slice(0, 6) : POPULAR.map(toolById);
    tiles.replaceChildren(
      h('div.tiles', {}, tile('#/files', 'folder', 'My files', 0), tile('#/bin', 'trash', 'Recycle bin', 1), tile('#/print', 'print', 'Print', 2), tile('#/tools', 'tools', 'All tools', 3)),
      h('h2.group-title', {}, starred.length ? 'Your favourites' : 'Popular tools'),
      h('div.tiles.three', {}, shown.map((tool, i) => tile(`#/${tool.id}`, tool.icon, tool.title, i + 4))));
  };
  const recent = h('section');
  const drawRecent = async () => {
    const { files, work } = await recentLists(drawRecent, useIn, 4);
    if (gone || (!files && !work)) return recent.replaceChildren();
    return recent.replaceChildren(
      h('div.recent-head', {}, h('h2.group-title', {}, 'Recent'), h('a.button.small', { href: '#/recent' }, 'See all')),
      ...[files, work].filter(Boolean));
  };
  drawTiles();
  root.replaceChildren(
    h('section.hero', {},
      h('div', {},
        h('h1', {}, 'Your PDF desk, private by design'),
        h('p', {}, 'Convert, edit and secure documents right on this device. Nothing is uploaded, there is no account, and there is no limit.'),
        h('button.button.install', { type: 'button', 'data-install': true, html: icon('install') }, 'Install app')),
      quickDrop()),
    tiles, recent,
    h('div.home-groups', {}, toolGroups(drawTiles)),
  );
  refreshInstall();
  drawRecent();
  return () => { gone = true; };
}

/* ---------- Routing ---------- */

function useIn(tool, files) {
  handover = files;
  if (location.hash === `#/${tool.id}`) route();
  else location.hash = `#/${tool.id}`;
}

const PAGES = {
  recent: ['Recent', (root) => recentPage(root, { useIn })],
  favourites: ['Favourites', (root) => favouritesPage(root, { useIn, card, favourites })],
  tools: ['Tools', toolsPage],
  files: ['My files', (root, folder) => filesPage(root, { folder, useIn })],
  bin: ['Recycle bin', binPage],
};

let first = true;
function route() {
  const [id, detail] = location.hash.replace(/^#\/?/, '').split('/');
  if (id === 'main') return; // the skip link
  leave?.();
  setMenu(false);
  for (const box of document.querySelectorAll('dialog')) box.close();
  const tool = toolById(id);
  const place = Object.hasOwn(PAGES, id) ? PAGES[id] : null;
  const here = tool || place ? `#/${id}` : '#/';
  for (const link of document.querySelectorAll('[data-route]')) {
    const current = link.dataset.route === here || (link.dataset.route === '#/tools' && tool && link.classList.contains('tab'));
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  main.replaceChildren();
  document.title = tool || place ? `${tool?.title ?? place[0]} | ZaK PDF` : 'ZaK PDF: private PDF tools in your browser';
  leave = (tool ? openTool(tool, main, handover ?? []) : place ? place[1](main, detail) : dashboard(main)) ?? null;
  handover = null;
  scrollTo(0, 0);
  if (!first) main.focus({ preventScroll: true });
  first = false;
}

addEventListener('hashchange', route);
initPwa();
route();
