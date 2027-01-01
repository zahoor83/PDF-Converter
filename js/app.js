import { GROUPS, TOOLS, toolById } from './tools.js';
import { icon } from './icons.js';
import { extOf } from './core/util.js';
import { $, h, store, toast } from './ui.js';
import { initPwa, refreshInstall } from './pwa.js';
import { openTool } from './workspace.js';

const main = $('#main');
let leave = null; // cleans up the tool that is open

/* ---------- Frame ---------- */

const navLink = (href, name, label) =>
  h('a.nav-link', { href, html: icon(name), 'data-route': href }, label);

$('#nav').append(
  navLink('#/', 'home', 'Dashboard'),
  ...GROUPS.flatMap((group) => [
    h('p.nav-group', {}, group),
    ...TOOLS.filter((tool) => tool.group === group).map((tool) => navLink(`#/${tool.id}`, tool.icon, tool.title)),
  ]),
);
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
  const tool = pdfs ? toolById(files.length > 1 ? 'merge' : 'organize') : TOOLS.find(fits);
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

function dashboard() {
  document.title = 'ZaK PDF: private PDF tools in your browser';
  const recent = store.get('zakpdf-recent', []).filter((item) => toolById(item.tool));
  const ago = (time) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const recentList = h('section', { id: 'recent' },
    h('div.recent-head', {}, h('h2.group-title', {}, 'Recent work'),
      h('button.button.small', { type: 'button', onclick: () => { store.set('zakpdf-recent', []); recentList.remove(); } }, 'Clear')),
    h('ul.recent', {}, recent.map((item) =>
      h('li', {}, h('a', { href: `#/${item.tool}` }, toolById(item.tool).title),
        h('span.muted', {}, `${item.count} file${item.count === 1 ? '' : 's'} created, ${ago(item.time)}`)))));

  main.replaceChildren(
    h('section.hero', {},
      h('div', {},
        h('h1', {}, 'Your PDF desk, private by design'),
        h('p', {}, 'Convert, organize and secure documents right on this device. Nothing is uploaded, there is no account, and there is no limit.'),
        h('button.button.install', { type: 'button', 'data-install': true, html: icon('install') }, 'Install app')),
      quickDrop()),
    ...GROUPS.map((group) =>
      h('section', {}, h('h2.group-title', {}, group),
        h('div.cards', {}, TOOLS.filter((tool) => tool.group === group).map((tool) =>
          h('a.card', { href: `#/${tool.id}`, html: icon(tool.icon) }, h('h3', {}, tool.title), h('p', {}, tool.description)))))),
    ...(recent.length ? [recentList] : []),
  );
  refreshInstall();
}

/* ---------- Routing ---------- */

let first = true;
function route() {
  const id = location.hash.replace(/^#\/?/, '');
  if (id === 'main') return; // the skip link
  leave?.();
  leave = null;
  setMenu(false);
  const tool = toolById(id);
  for (const link of document.querySelectorAll('[data-route]')) {
    const current = link.dataset.route === (tool ? `#/${tool.id}` : '#/');
    if (current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (tool) {
    document.title = `${tool.title} | ZaK PDF`;
    leave = openTool(tool, main, handover ?? []);
  } else dashboard();
  handover = null;
  scrollTo(0, 0);
  if (!first) main.focus({ preventScroll: true });
  first = false;
}

addEventListener('hashchange', route);
initPwa();
route();
