// The screen shared by every tool: files in, options, progress, results out.
import { icon } from './icons.js';
import { UserError, extOf, formatBytes, safeFilename, uniqueNames, dateStamp } from './core/util.js';
import { LockedError, openForView } from './core/pdf.js';
import { loadZip } from './core/libs.js';
import { canShare, download, h, iconButton, store, toast } from './ui.js';
import { pageGrid } from './page-grid.js';
import { stage } from './stage.js';
import { formPanel } from './form-panel.js';
import { textEditor } from './text-editor.js';
import { annotator } from './annotator.js';
import { pickSaved } from './files-page.js';
import { addFiles as saveToLibrary } from './core/library.js';

const MIME = {
  pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', txt: 'text/plain;charset=utf-8',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
const LARGE = 150 * 1024 * 1024;

export function openTool(tool, root, initialFiles) {
  let items = []; // { file, url, pages, error }
  let results = [];
  let job = null;
  let grid = null;
  let closed = false;
  const values = Object.fromEntries(tool.options.map((option) => [option.id, option.value]));
  const urls = new Set();

  /* ---------- Files ---------- */

  const input = h('input', {
    type: 'file', hidden: true, id: 'file-input', multiple: Boolean(tool.multiple),
    accept: tool.accept.map((ext) => `.${ext}`).join(','),
    onchange: () => {
      addFiles([...input.files]);
      input.value = '';
    },
  });
  const dropTitle = h('strong');
  const drop = h('button.drop', {
    type: 'button',
    html: icon('upload'),
    onclick: () => input.click(),
    ondragover: () => drop.classList.add('over'),
    ondragleave: () => drop.classList.remove('over'),
    ondrop: (event) => {
      drop.classList.remove('over');
      addFiles([...event.dataTransfer.files]);
    },
  }, dropTitle, h('span', {}, [...new Set(tool.accept.map((ext) => ext.toUpperCase()))].filter((ext) => !['JPEG', 'HTM', 'MARKDOWN'].includes(ext)).join(', ')));

  function addFiles(files) {
    if (!files.length || job) return;
    const good = files.filter((file) => tool.accept.includes(extOf(file.name)) && file.size > 0);
    const fresh = good.filter((file) => !items.some(({ file: old }) => old.name === file.name && old.size === file.size && old.lastModified === file.lastModified));
    if (files.some((file) => extOf(file.name) === 'doc')) toast('Old .doc files are not supported. Open the file in Word and save it as .docx.', 'error');
    else if (good.length < files.length) toast(`${files.length - good.length} file(s) skipped: empty, or not a type this tool accepts.`, 'error');
    else if (!fresh.length) toast('Already in the list.');
    if (!fresh.length) return;

    const added = (tool.multiple ? fresh : fresh.slice(0, 1)).map((file) => {
      const item = { file, url: null, pages: null, error: null };
      if (tool.paste) {
        item.url = URL.createObjectURL(file);
        urls.add(item.url);
      }
      return item;
    });
    if (!tool.multiple) items.splice(0).forEach(release);
    items.push(...added);
    if (items.reduce((sum, { file }) => sum + file.size, 0) > LARGE) toast('These files are large. On a phone this may be slow or run out of memory.');
    changed();
    if (tool.accept.includes('pdf')) inspect(added);
  }

  /** Read page counts one at a time and report damaged or locked files before the work starts. */
  async function inspect(added) {
    for (const item of added) {
      if (extOf(item.file.name) !== 'pdf') continue;
      if (closed || !items.includes(item)) continue;
      try {
        const doc = await openForView(item.file);
        item.pages = doc.numPages;
        const wanted = () => !closed && items.includes(item);
        if (tool.panel && tool.panel !== 'form' && wanted()) {
          grid = { pages: pageGrid, edit: textEditor, annotate: annotator }[tool.panel]?.(doc, clearResults) ?? stage(doc, tool.panel, clearResults);
          gridHost.replaceChildren(grid.element);
        } else {
          await doc.loadingTask.destroy();
          if (tool.panel === 'form') {
            const panel = await formPanel(item.file, clearResults);
            if (wanted()) {
              grid = panel;
              gridHost.replaceChildren(grid.element);
            }
          }
        }
      } catch (error) {
        if (!(error instanceof UserError)) console.error(error);
        if (error instanceof LockedError && tool.acceptsLocked) item.pages = 'locked';
        else item.error = error instanceof UserError ? error.message : 'This file could not be read.';
      }
      if (!closed) renderFiles();
    }
  }

  function release(item) {
    if (item.url) {
      URL.revokeObjectURL(item.url);
      urls.delete(item.url);
    }
    if (tool.panel) {
      grid?.destroy();
      grid = null;
      gridHost.replaceChildren();
    }
  }

  function remove(item) {
    items = items.filter((other) => other !== item);
    release(item);
    changed();
  }

  function move(from, to) {
    if (to < 0 || to >= items.length || from === to) return;
    items.splice(to, 0, ...items.splice(from, 1));
    changed();
  }

  /** Results always match the files and options on screen, so any change removes old ones. */
  function clearResults() {
    results = [];
    output.replaceChildren();
  }
  function changed() {
    clearResults();
    renderFiles();
    renderOptions();
  }

  const list = h('ul.files');
  const count = h('h2');
  const sort = h('button.button.small', { type: 'button', onclick: () => {
    items.sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true, sensitivity: 'base' }));
    changed();
  } }, 'Sort by name');
  const clear = h('button.button.small', { type: 'button', onclick: () => {
    items.splice(0).forEach(release);
    changed();
  } }, 'Clear');
  const filePanel = h('section.panel', { hidden: true }, h('div.section-head', {}, count, sort, clear), list);
  const gridHost = h('div');

  let dragged = null;
  function renderFiles() {
    filePanel.hidden = !items.length;
    drop.classList.toggle('compact', items.length > 0);
    dropTitle.textContent = items.length
      ? tool.multiple ? 'Add more files' : 'Choose a different file'
      : tool.multiple ? 'Choose files, or drop them here' : 'Choose a file, or drop it here';
    count.textContent = `${items.length} file${items.length === 1 ? '' : 's'}`;
    sort.hidden = items.length < 2;
    for (const button of [sort, clear, drop]) button.disabled = Boolean(job);

    list.replaceChildren(...items.map((item, index) => {
      const ordered = tool.multiple && items.length > 1;
      const meta = item.error ?? [
        formatBytes(item.file.size),
        item.pages === 'locked' ? 'password-protected' : item.pages && `${item.pages} page${item.pages === 1 ? '' : 's'}`,
      ].filter(Boolean).join(', ');
      const row = h('li', {
        draggable: ordered && !job,
        ondragstart: (event) => {
          dragged = index;
          event.dataTransfer.effectAllowed = 'move';
          event.dataTransfer.setData('text/plain', item.file.name);
          row.classList.add('dragging');
        },
        ondragend: () => {
          dragged = null;
          row.classList.remove('dragging');
        },
        ondrop: () => dragged !== null && move(dragged, index),
      },
      h('span.thumb', {}, item.url ? h('img', { src: item.url, alt: '', loading: 'lazy', draggable: false }) : extOf(item.file.name).toUpperCase()),
      h('div.file-text', {},
        h('div.file-name', { title: item.file.name }, item.file.name),
        h(item.error ? 'div.file-meta.bad' : 'div.file-meta', {}, meta)),
      h('div.row-actions', {},
        ordered && iconButton('up', `Move ${item.file.name} up`, () => move(index, index - 1), { disabled: index === 0 || Boolean(job) }),
        ordered && iconButton('down', `Move ${item.file.name} down`, () => move(index, index + 1), { disabled: index === items.length - 1 || Boolean(job) }),
        iconButton('close', `Remove ${item.file.name}`, () => remove(item), { disabled: Boolean(job) })));
      return row;
    }));
    renderRun();
  }

  /* ---------- Options ---------- */

  const optionHost = h('div', { style: 'display:grid;gap:16px' });
  const run = h('button.button.primary.wide', { type: 'submit' }, tool.action);
  const form = h('form.panel.options', {
    'aria-label': 'Options',
    novalidate: true,
    onsubmit: (event) => {
      event.preventDefault();
      start();
    },
  }, h('h2', {}, tool.options.length ? 'Options' : 'Ready when you are'), optionHost, run, tool.note && h('p.note', {}, tool.note));

  const controls = tool.options.map((option) => {
    const id = `option-${option.id}`;
    const update = (value) => {
      values[option.id] = value;
      clearResults();
      renderOptions();
    };
    if (option.type === 'checkbox') {
      const box = h('input', { type: 'checkbox', id, checked: option.value, onchange: () => update(box.checked) });
      return { option, element: h('label.check', {}, box, option.label) };
    }
    const control = option.type === 'select'
      ? h('select', { id, onchange: () => update(control.value) }, option.choices.map(([value, label]) => h('option', { value, selected: value === option.value }, label)))
      : h('input', {
        id, type: option.type, value: option.value, placeholder: option.placeholder, min: option.min, maxlength: option.maxlength,
        autocomplete: option.autocomplete ?? 'off', oninput: () => update(control.value),
      });
    return { option, element: h('div.field', {}, h('label', { htmlFor: id }, option.label), control) };
  });
  optionHost.append(...controls.map(({ element }) => element));

  function renderOptions() {
    for (const { option, element } of controls) element.hidden = option.when ? !option.when(values, items) : false;
    optionHost.hidden = controls.every(({ element }) => element.hidden);
  }
  function renderRun() {
    run.disabled = Boolean(job) || items.length < (tool.min ?? 1) || items.some((item) => item.error) || (tool.panel && !grid);
  }

  /* ---------- Running ---------- */

  const output = h('div', { 'aria-live': 'polite', style: 'display:grid;gap:14px' });

  async function start() {
    if (run.disabled) return;
    clearResults();
    job = new AbortController();
    const { signal } = job;
    const label = h('span', {}, 'Starting');
    const fill = h('i');
    const bar = h('div.bar', { role: 'progressbar', 'aria-label': tool.action, 'aria-valuemin': 0, 'aria-valuemax': 100 }, fill);
    const cancel = h('button.button.small', { type: 'button', onclick: () => {
      job.abort();
      cancel.disabled = true;
      label.textContent = 'Stopping';
    } }, 'Cancel');
    output.replaceChildren(h('section.panel.progress', { 'aria-live': 'off' }, h('div.progress-top', {}, label, cancel), bar));
    output.scrollIntoView({ block: 'nearest' });
    form.inert = true;
    gridHost.inert = true;
    renderFiles();

    let painted = 0;
    const progress = (fraction, text) => {
      const percent = Math.round(Math.min(1, fraction) * 100);
      fill.style.width = `${percent}%`;
      bar.setAttribute('aria-valuenow', percent);
      if (!signal.aborted) label.textContent = text;
      painted = percent;
    };

    try {
      progress(painted, 'Loading the tool');
      await new Promise((resolve) => setTimeout(resolve, 30)); // let the progress bar appear
      const { outputs, warnings = [] } = await tool.run({
        files: items.map((item) => item.file), options: { ...values }, plan: grid?.plan(), progress, signal,
      });
      signal.throwIfAborted();
      const names = uniqueNames(outputs.map((item) => safeFilename(item.name)));
      results = outputs.map((item, i) => ({
        name: names[i], before: item.before, blob: new Blob([item.bytes], { type: MIME[extOf(names[i])] }),
      }));
      showResults([...new Set(warnings)]);
      if (results.length) {
        const recent = store.get('zakpdf-recent', []);
        store.set('zakpdf-recent', [{ tool: tool.id, count: results.length, time: Date.now() }, ...recent].slice(0, 30));
      }
    } catch (error) {
      if (closed) return;
      if (signal.aborted) {
        output.replaceChildren();
        toast('Cancelled. Your files are unchanged.');
      } else {
        if (!(error instanceof UserError)) console.error(error);
        const text = error instanceof UserError ? error.message : 'This did not work. The file may be damaged or too large for this device.';
        output.replaceChildren(h('p.message.error', { role: 'alert' }, text));
      }
    } finally {
      job = null;
      form.inert = false;
      gridHost.inert = false;
      if (!closed) renderFiles();
    }
  }

  /* ---------- Results ---------- */

  async function saveAll(button) {
    button.disabled = true;
    try {
      const { zipSync } = await loadZip();
      const names = uniqueNames(results.map((item) => item.name));
      const entries = {};
      for (const [i, item] of results.entries()) entries[names[i]] = [new Uint8Array(await item.blob.arrayBuffer()), { level: 0 }];
      const bytes = zipSync(entries, { level: 0 }); // stored, not compressed: fast, and needs no worker
      download(new Blob([bytes], { type: 'application/zip' }), `zak-pdf-${tool.id}-${dateStamp()}.zip`);
    } catch (error) {
      console.error(error);
      toast('The ZIP could not be created. Download the files one by one instead.', 'error');
    }
    button.disabled = false;
  }

  async function share() {
    try {
      await navigator.share({ files: results.map((item) => new File([item.blob], item.name, { type: item.blob.type })) });
    } catch (error) {
      if (error.name !== 'AbortError') toast('Sharing did not work here. Use Download instead.', 'error');
    }
  }

  function showResults(warnings) {
    const nodes = warnings.map((text) => h('p.message.warning', {}, text));
    if (results.length) {
      const shareable = canShare(results.map((item) => new File([item.blob], item.name, { type: item.blob.type })));
      const all = h('button.button.small', { type: 'button', onclick: () => saveAll(all) }, 'Download all (ZIP)');
      const keep = h('button.button.small', { type: 'button', html: icon('folder'), onclick: async () => {
        keep.disabled = true;
        try {
          await saveToLibrary(results.map((item) => new File([item.blob], item.name, { type: item.blob.type })));
          toast('Saved in My files.');
        } catch (error) {
          keep.disabled = false;
          toast(error instanceof UserError ? error.message : 'The files could not be saved here.', 'error');
        }
      } }, 'Save to My files');
      nodes.unshift(h('section.panel.results', {},
        h('div.section-head', {},
          h('h2', {}, results.length === 1 ? 'Your file is ready' : `${results.length} files are ready`),
          shareable && h('button.button.small', { type: 'button', onclick: share, html: icon('share') }, 'Share'),
          keep,
          results.length > 1 && all),
        h('ul.files', {}, results.map((item) => {
          const ext = extOf(item.name);
          const name = h('input.rename', {
            value: item.name.slice(0, -(ext.length + 1)), 'aria-label': `File name for ${item.name}`, title: 'Click to rename', spellcheck: false,
            onchange: () => {
              item.name = safeFilename(`${name.value.trim() || 'document'}.${ext}`);
              name.value = item.name.slice(0, -(ext.length + 1));
            },
          });
          const saved = item.before ? `, ${Math.round((1 - item.blob.size / item.before) * 100)}% smaller than ${formatBytes(item.before)}` : '';
          return h('li', {}, h('span.thumb', {}, ext.toUpperCase()),
            h('div.file-text', {}, name, h('div.file-meta', {}, `${formatBytes(item.blob.size)}${saved}`)),
            h('button.button.primary.small', { type: 'button', onclick: () => download(item.blob, item.name) }, 'Download'));
        }))));
    }
    output.replaceChildren(...nodes);
    output.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ---------- Clipboard ---------- */

  const pasted = (blob) => {
    const ext = { 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }[blob.type] ?? 'jpg';
    return new File([blob], `pasted-${Date.now()}.${ext}`, { type: blob.type });
  };
  const onPaste = (event) => {
    const files = [...(event.clipboardData?.files ?? [])];
    if (!files.length) return;
    event.preventDefault();
    addFiles(files.map((file) => (file.name === 'image.png' ? pasted(file) : file)));
  };
  document.addEventListener('paste', onPaste);
  const pasteButton = tool.paste && navigator.clipboard?.read && h('button.button.small', {
    type: 'button',
    html: icon('paste'),
    onclick: async () => {
      try {
        for (const entry of await navigator.clipboard.read()) {
          const type = entry.types.find((name) => name.startsWith('image/'));
          if (type) return addFiles([pasted(await entry.getType(type))]);
        }
        toast('There is no image on the clipboard.');
      } catch {
        toast('The browser did not allow reading the clipboard. Try pasting with Ctrl+V.', 'error');
      }
      return undefined;
    },
  }, 'Paste an image');

  const savedButton = h('button.button.small', { type: 'button', html: icon('folder'), onclick: async () => {
    try {
      const files = await pickSaved(tool.accept, tool.multiple);
      if (!closed) addFiles(files);
    } catch (error) {
      toast(error instanceof UserError ? error.message : 'My files could not be opened.', 'error');
    }
  } }, 'From My files');

  /* ---------- Assemble ---------- */

  root.replaceChildren(
    h('div.tool-head', {}, h('h1', {}, tool.title), h('p', {}, tool.description)),
    h('div.tool-grid', {},
      h('div.tool-main', {}, drop, input, h('div.dialog-actions', {}, savedButton, pasteButton || null), filePanel, gridHost, output),
      form),
  );
  renderFiles();
  renderOptions();
  addFiles(initialFiles);

  const warn = (event) => (job || results.length) && event.preventDefault();
  addEventListener('beforeunload', warn);

  return () => {
    closed = true;
    job?.abort();
    grid?.destroy();
    for (const url of urls) URL.revokeObjectURL(url);
    document.removeEventListener('paste', onPaste);
    removeEventListener('beforeunload', warn);
  };
}
