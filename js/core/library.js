// "My files": folders and files kept in this browser's own storage (IndexedDB).
import { UserError, extOf, safeFilename, uniqueNames } from './util.js';

const KEEP_DAYS = 30;
let opening = null;

const wait = (request) => new Promise((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('zakpdf', 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('items', { keyPath: 'id' });
      request.result.createObjectStore('blobs');
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => request.result.close();
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((error) => {
    opening = null;
    console.error(error);
    throw new UserError('This browser does not allow saving files here. Private windows often block it.');
  });
  return opening;
}

/** Run work inside one transaction; nothing is kept unless all of it succeeds. */
async function change(work) {
  const db = await open();
  const tx = db.transaction(['items', 'blobs'], 'readwrite');
  const done = new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error ?? new Error('The change was cancelled'));
    tx.onerror = () => reject(tx.error);
  });
  done.catch(() => {});
  try {
    const result = await work(tx.objectStore('items'), tx.objectStore('blobs'));
    await done;
    return result;
  } catch (error) {
    try { tx.abort(); } catch { /* already finished */ }
    if (error?.name === 'QuotaExceededError') throw new UserError('This device has no more space for files here. Empty the recycle bin or remove some files.');
    throw error;
  }
}

export async function allItems() {
  const db = await open();
  return wait(db.transaction('items').objectStore('items').getAll());
}

const byName = (a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) : a.kind === 'folder' ? -1 : 1);

/** An item is in the bin when it, or any folder above it, was deleted. */
export function inBin(item, byId) {
  for (let node = item; node; node = byId.get(node.parent)) if (node.deletedAt) return true;
  return false;
}
export const index = (items) => new Map(items.map((item) => [item.id, item]));
export const childrenOf = (items, parent) => items.filter((item) => item.parent === parent && !item.deletedAt).sort(byName);
export const liveFiles = (items) => {
  const byId = index(items);
  return items.filter((item) => item.kind === 'file' && !inBin(item, byId));
};
export function pathOf(id, byId) {
  const path = [];
  for (let node = byId.get(id); node; node = byId.get(node.parent)) path.unshift(node);
  return path;
}

/** Give `name` a number if a visible item beside it already uses it. */
const freeName = (items, parent, name, except) =>
  uniqueNames([...childrenOf(items, parent).filter((item) => item.id !== except).map((item) => item.name), name]).at(-1);

export async function addFiles(files, parent = null) {
  const added = await change(async (items, blobs) => {
    const existing = await wait(items.getAll());
    return files.map((file) => {
      const item = {
        id: crypto.randomUUID(), kind: 'file', name: freeName(existing, parent, safeFilename(file.name)), parent,
        size: file.size, type: file.type, added: Date.now(), used: Date.now(), star: false, deletedAt: null,
      };
      existing.push(item);
      items.put(item);
      blobs.put(file, item.id);
      return item;
    });
  });
  navigator.storage?.persist?.().catch(() => {}); // ask the browser not to clear these when space is short
  return added;
}

export const addFolder = (name, parent = null) => change(async (items) => {
  const folder = {
    id: crypto.randomUUID(), kind: 'folder', name: freeName(await wait(items.getAll()), parent, safeFilename(name)),
    parent, added: Date.now(), deletedAt: null,
  };
  items.put(folder);
  return folder;
});

const update = (id, edit) => change(async (items) => {
  const all = await wait(items.getAll());
  const item = all.find((other) => other.id === id);
  if (!item) throw new UserError('That item no longer exists. It may have been removed in another tab.');
  edit(item, all);
  items.put(item);
  return item;
});

export const rename = (id, name) => update(id, (item, all) => {
  const ext = item.kind === 'file' ? extOf(item.name) : '';
  const wanted = ext && extOf(name) !== ext ? `${name}.${ext}` : name;
  item.name = freeName(all, item.parent, safeFilename(wanted), id);
});

export const move = (id, parent) => update(id, (item, all) => {
  const byId = index(all);
  if (pathOf(parent, byId).some((folder) => folder.id === id)) throw new UserError('A folder cannot be moved into itself.');
  item.name = freeName(all, parent, item.name, id);
  item.parent = parent;
});

export const toggleStar = (id) => update(id, (item) => { item.star = !item.star; });
export const touch = (id) => update(id, (item) => { item.used = Date.now(); });
export const toBin = (id) => update(id, (item) => { item.deletedAt = Date.now(); });

export const restore = (id) => update(id, (item, all) => {
  const byId = index(all);
  item.deletedAt = null;
  const parent = byId.get(item.parent);
  if (item.parent && (!parent || inBin(parent, byId))) item.parent = null; // its folder is gone, so it returns to the top
  item.name = freeName(all, item.parent, item.name, id);
});

/** Delete for good. Items thrown away separately from inside a folder stay in the bin. */
export const destroy = (ids) => change(async (items, blobs) => {
  const all = await wait(items.getAll());
  const remove = (id) => {
    items.delete(id);
    blobs.delete(id);
    for (const child of all) if (child.parent === id && !child.deletedAt) remove(child.id);
  };
  ids.forEach(remove);
});

/** Items thrown away more than 30 days ago are removed when the bin is opened. */
export async function binItems() {
  const limit = Date.now() - KEEP_DAYS * 86_400_000;
  const all = await allItems();
  const old = all.filter((item) => item.deletedAt && item.deletedAt < limit);
  if (old.length) await destroy(old.map((item) => item.id));
  return all.filter((item) => item.deletedAt >= limit && item.deletedAt).sort((a, b) => b.deletedAt - a.deletedAt);
}

export const daysLeft = (item) => Math.max(1, Math.ceil(KEEP_DAYS - (Date.now() - item.deletedAt) / 86_400_000));

export async function readFile(item) {
  const db = await open();
  const blob = await wait(db.transaction('blobs').objectStore('blobs').get(item.id));
  if (!blob) throw new UserError(`“${item.name}” could not be read from this device.`);
  return new File([blob], item.name, { type: item.type || blob.type, lastModified: item.added });
}
