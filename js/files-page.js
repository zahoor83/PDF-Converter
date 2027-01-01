// My files, Recycle bin, Recent and Favourites.
import * as library from './core/library.js';
import { UserError, extOf, formatBytes } from './core/util.js';
import { icon } from './icons.js';
import { printPdf } from './print.js';
import { TOOLS, toolById } from './tools.js';
import { canShare, dialog, download, h, iconButton, store, toast } from './ui.js';

const fail = (error) => {
  if (!(error instanceof UserError)) console.error(error);
  toast(error instanceof UserError ? error.message : 'This did not work. Try again.', 'error');
};
const when = (time) => new Date(time).toLocaleDateString(undefined, { dateStyle: 'medium' });

/* ---------- Small dialogs ---------- */

function ask(title, label, value, action) {
  return new Promise((resolve) => {
    const input = h('input', { id: 'ask-input', value, maxlength: 120, autocomplete: 'off' });
    let answer = null;
    const box = dialog(title, h('form.stack', { onsubmit: (event) => {
      event.preventDefault();
      if (!input.value.trim()) return;
      answer = input.value.trim();
      box.close();
    } }, h('div.field', {}, h('label', { htmlFor: 'ask-input' }, label), input), h('button.button.primary', { type: 'submit' }, action)));
    box.addEventListener('close', () => resolve(answer));
    input.select();
  });
}

function confirmDialog(title, text, action) {
  return new Promise((resolve) => {
    let yes = false;
    const box = dialog(title, h('p', {}, text), h('div.dialog-actions', { style: 'margin-top:16px' },
      h('button.button.primary', { type: 'button', onclick: () => { yes = true; box.close(); } }, action),
      h('button.button', { type: 'button', onclick: () => box.close() }, 'Cancel')));
    box.addEventListener('close', () => resolve(yes));
  });
}

async function chooseFolder(item) {
  const items = await library.allItems();
  const byId = library.index(items);
  const folders = items
    .filter((folder) => folder.kind === 'folder' && !library.inBin(folder, byId) && !library.pathOf(folder.id, byId).some((node) => node.id === item.id))
    .map((folder) => ({ id: folder.id, label: library.pathOf(folder.id, byId).map((node) => node.name).join(' / ') }))
    .sort((a, b) => a.label.localeCompare(b.label));
  return new Promise((resolve) => {
    let chosen; // undefined: closed without choosing; null: the top level
    const pick = (id) => () => {
      chosen = id;
      box.close();
    };
    const box = dialog(`Move “${item.name}”`, h('div.menu', {},
      [{ id: null, label: 'My files' }, ...folders].map(({ id, label }) =>
        h('button.menu-item', { type: 'button', disabled: id === item.parent, html: icon('folder'), onclick: pick(id) }, label))));
    box.addEventListener('close', () => resolve(chosen));
  });
}

/** Pick saved files for a tool. Resolves to File objects. */
export async function pickSaved(accept, multiple) {
  const items = await library.allItems();
  const byId = library.index(items);
  const files = library.liveFiles(items).filter((item) => accept.includes(extOf(item.name))).sort((a, b) => b.used - a.used);
  return new Promise((resolve) => {
    let chosen = [];
    const boxes = files.map((item) => h('input', { type: multiple ? 'checkbox' : 'radio', name: 'saved' }));
    const box = dialog('My files', files.length
      ? h('form.stack', { onsubmit: (event) => {
        event.preventDefault();
        chosen = files.filter((_, i) => boxes[i].checked);
        box.close();
      } }, h('div.pick-list', {}, files.map((item, i) => h('label.check', {}, boxes[i], h('span', {}, [...library.pathOf(item.parent, byId).map((node) => node.name), item.name].join(' / '))))),
      h('button.button.primary', { type: 'submit' }, 'Use these files'))
      : h('p', {}, 'There are no saved files that this tool can open. Import them in My files first.'));
    box.addEventListener('close', async () => {
      try {
        resolve(await Promise.all(chosen.map(library.readFile)));
      } catch (error) {
        fail(error);
        resolve([]);
      }
    });
  });
}

/* ---------- Rows ---------- */

function openWith(item, useIn) {
  const tools = TOOLS.filter((tool) => tool.accept.includes(extOf(item.name)) && tool.id !== 'print');
  const box = dialog(`Open “${item.name}” with`, h('div.menu', {}, tools.map((tool) =>
    h('button.menu-item', { type: 'button', html: icon(tool.icon), onclick: async () => {
      box.close();
      try {
        const file = await library.readFile(item);
        await library.touch(item.id);
        useIn(tool, [file]);
      } catch (error) { fail(error); }
    } }, tool.title))));
}

function fileMenu(item, refresh, useIn) {
  const act = (work) => async () => {
    box.close();
    try {
      await work();
      await refresh();
    } catch (error) { fail(error); }
  };
  const entry = (name, text, work) => h('button.menu-item', { type: 'button', html: icon(name), onclick: act(work) }, text);
  const isFile = item.kind === 'file';
  const sharing = isFile && canShare([new File(['x'], item.name, { type: item.type })]);
  const box = dialog(item.name, h('div.menu', {},
    isFile && entry('right', 'Open with a tool', () => openWith(item, useIn)),
    isFile && entry('install', 'Download', async () => download(await library.readFile(item), item.name)),
    sharing && entry('share', 'Share', async () => navigator.share({ files: [await library.readFile(item)] }).catch((error) => { if (error.name !== 'AbortError') throw error; })),
    isFile && extOf(item.name) === 'pdf' && entry('print', 'Print', async () => {
      toast('Preparing the pages');
      await printPdf(await library.readFile(item));
    }),
    isFile && entry(item.star ? 'starred' : 'star', item.star ? 'Remove from Favourites' : 'Add to Favourites', () => library.toggleStar(item.id)),
    entry('edit', 'Rename', async () => {
      const name = await ask('Rename', 'New name', isFile ? item.name.slice(0, -(extOf(item.name).length + 1)) : item.name, 'Rename');
      if (name) await library.rename(item.id, name);
    }),
    entry('move', 'Move to a folder', async () => {
      const parent = await chooseFolder(item);
      if (parent !== undefined) await library.move(item.id, parent);
    }),
    entry('trash', 'Move to recycle bin', async () => {
      await library.toBin(item.id);
      toast(`“${item.name}” is in the recycle bin.`);
    })));
}

function row(item, { refresh, useIn, items }) {
  const folder = item.kind === 'folder';
  const count = folder && library.childrenOf(items, item.id).length;
  const meta = folder ? `${count} item${count === 1 ? '' : 's'}` : `${formatBytes(item.size)}, ${when(item.added)}`;
  return h('li', {},
    h(folder ? 'a.file-open' : 'button.file-open', folder ? { href: `#/files/${item.id}` } : { type: 'button', onclick: () => openWith(item, useIn) },
      h('span.thumb', { html: folder ? icon('folder') : '' }, folder ? null : extOf(item.name).toUpperCase() || 'FILE'),
      h('span.file-text', {}, h('span.file-name', {}, item.name), h('span.file-meta', {}, meta))),
    iconButton('more', `Options for ${item.name}`, () => fileMenu(item, refresh, useIn)));
}

const head = (title, text, ...actions) =>
  h('div.tool-head.page-head', {}, h('div', {}, h('h1', {}, title), text && h('p', {}, text)), actions.length ? h('div.dialog-actions', {}, actions) : null);
const empty = (text) => h('p.panel.muted', {}, text);

/** Each page redraws itself after a change, unless the person has already gone elsewhere. */
function page(root, build) {
  let gone = false;
  const refresh = async () => {
    try {
      const content = await build(refresh);
      if (!gone) root.replaceChildren(...content.filter(Boolean));
    } catch (error) {
      if (!gone) root.replaceChildren(h('p.message.error', { role: 'alert' }, error instanceof UserError ? error.message : 'Your files could not be opened.'));
      if (!(error instanceof UserError)) console.error(error);
    }
  };
  refresh();
  return () => { gone = true; };
}

/* ---------- Pages ---------- */

export const filesPage = (root, { folder = null, useIn }) => page(root, async (refresh) => {
  const items = await library.allItems();
  const byId = library.index(items);
  const here = byId.get(folder) && !library.inBin(byId.get(folder), byId) ? folder : null;
  const path = library.pathOf(here, byId);
  const bring = async (files) => {
    if (!files.length) return;
    try {
      const added = await library.addFiles(files, here);
      toast(`${added.length} file${added.length === 1 ? '' : 's'} imported.`);
    } catch (error) { fail(error); }
    refresh();
  };
  const input = h('input', { type: 'file', multiple: true, hidden: true, id: 'import-input', onchange: () => bring([...input.files]) });
  const list = library.childrenOf(items, here);
  const drop = h('div.panel.file-drop', {
    ondragover: () => drop.classList.add('over'),
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (event) => {
      drop.classList.remove('over');
      bring([...event.dataTransfer.files]);
    },
  }, list.length ? h('ul.files', {}, list.map((item) => row(item, { refresh, useIn, items })))
    : h('p.muted', {}, here ? 'This folder is empty. Import files, or move them here.' : 'No files yet. Import PDFs, photos or documents, and keep them in folders.'));
  return [
    head(path.at(-1)?.name ?? 'My files', null,
      h('button.button.primary', { type: 'button', html: icon('upload'), onclick: () => input.click() }, 'Import files'),
      h('button.button', { type: 'button', html: icon('newfolder'), onclick: async () => {
        const name = await ask('New folder', 'Folder name', '', 'Create folder');
        if (!name) return;
        try { await library.addFolder(name, here); } catch (error) { fail(error); }
        refresh();
      } }, 'New folder'),
      h('a.button', { href: '#/bin', html: icon('trash') }, 'Recycle bin')),
    input,
    path.length ? h('nav.crumbs', { 'aria-label': 'Folders' }, h('a', { href: '#/files' }, 'My files'),
      path.map((node, i) => [' / ', i === path.length - 1 ? h('span', { 'aria-current': 'page' }, node.name) : h('a', { href: `#/files/${node.id}` }, node.name)])) : null,
    drop,
    h('p.note', {}, 'Files are kept only in this browser on this device. Clearing the browser data removes them, so keep a copy of anything important.'),
  ];
});

export const binPage = (root) => page(root, async (refresh) => {
  const items = await library.binItems();
  const act = (work) => async () => {
    try { await work(); } catch (error) { fail(error); }
    refresh();
  };
  return [
    head('Recycle bin', 'Deleted files stay here for 30 days.', items.length && h('button.button', { type: 'button', html: icon('trash'), onclick: act(async () => {
      if (await confirmDialog('Empty the recycle bin?', `${items.length} item${items.length === 1 ? '' : 's'} will be deleted for good. This cannot be undone.`, 'Delete for good')) await library.destroy(items.map((item) => item.id));
    }) }, 'Empty bin')),
    items.length ? h('section.panel', {}, h('ul.files', {}, items.map((item) => h('li', {},
      h('span.thumb', { html: item.kind === 'folder' ? icon('folder') : '' }, item.kind === 'folder' ? null : extOf(item.name).toUpperCase()),
      h('div.file-text', {}, h('div.file-name', {}, item.name), h('div.file-meta', {}, `${library.daysLeft(item)} day${library.daysLeft(item) === 1 ? '' : 's'} left`)),
      h('div.row-actions', {},
        h('button.button.small', { type: 'button', onclick: act(async () => {
          await library.restore(item.id);
          toast(`“${item.name}” is back in My files.`);
        }) }, 'Restore'),
        iconButton('trash', `Delete ${item.name} for good`, act(async () => {
          if (await confirmDialog('Delete for good?', `“${item.name}”${item.kind === 'folder' ? ' and everything in it' : ''} will be deleted. This cannot be undone.`, 'Delete for good')) await library.destroy([item.id]);
        }))))))) : empty('The recycle bin is empty.'),
  ];
});

/** Recently used tools and files, also shown on the dashboard. */
export async function recentLists(refresh, useIn, limit = 30) {
  const items = await library.allItems().catch(() => []); // the rest of the page works without storage
  const files = library.liveFiles(items).sort((a, b) => b.used - a.used).slice(0, limit);
  const work = store.get('zakpdf-recent', []).filter((entry) => toolById(entry.tool)).slice(0, limit);
  return {
    files: files.length ? h('section.panel', {}, h('ul.files', {}, files.map((item) => row(item, { refresh, useIn, items })))) : null,
    work: work.length ? h('ul.recent', {}, work.map((entry) => h('li', {}, h('a', { href: `#/${entry.tool}` }, toolById(entry.tool).title),
      h('span.muted', {}, `${entry.count} file${entry.count === 1 ? '' : 's'} created, ${new Date(entry.time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}`)))) : null,
  };
}

export const recentPage = (root, { useIn }) => page(root, async (refresh) => {
  const { files, work } = await recentLists(refresh, useIn);
  return [
    head('Recent', null),
    h('h2.group-title', {}, 'Files'), files ?? empty('Files you import or save in My files appear here.'),
    h('div.recent-head', {}, h('h2.group-title', {}, 'Work'), work && h('button.button.small', { type: 'button', onclick: () => { store.set('zakpdf-recent', []); refresh(); } }, 'Clear')),
    work ?? empty('Tools you use appear here.'),
  ];
});

export const favouritesPage = (root, { useIn, card, favourites }) => page(root, async (refresh) => {
  const items = await library.allItems().catch(() => []);
  const files = library.liveFiles(items).filter((item) => item.star);
  const tools = favourites();
  return [
    head('Favourites', null),
    h('h2.group-title', {}, 'Tools'),
    tools.length ? h('div.cards', {}, tools.map((tool) => card(tool, refresh))) : empty('Tap the star on any tool to keep it here.'),
    h('h2.group-title', {}, 'Files'),
    files.length ? h('section.panel', {}, h('ul.files', {}, files.map((item) => row(item, { refresh, useIn, items })))) : empty('Open the options of a file in My files and choose Add to Favourites.'),
  ];
});
