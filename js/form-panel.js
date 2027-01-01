// Lists the fields of a PDF form so that they can be filled in.
import { readForm } from './core/pdf-extra.js';
import { h } from './ui.js';

export async function formPanel(file, onChange) {
  const fields = await readForm(file);
  const values = {};
  const rows = fields.map((field, index) => {
    const id = `form-field-${index}`;
    const set = (value) => {
      values[field.name] = value;
      onChange();
    };
    if (field.type === 'checkbox') {
      const box = h('input', { type: 'checkbox', id, checked: field.value, disabled: field.readOnly, onchange: () => set(box.checked) });
      return h('label.check', {}, box, field.label);
    }
    let control;
    if (field.type === 'choice') {
      control = h('select', { id, disabled: field.readOnly, onchange: () => set(control.value) },
        h('option', { value: '' }, 'Not chosen'),
        field.choices.map((choice) => h('option', { value: choice, selected: choice === field.value }, choice)));
    } else {
      control = h(field.multiline ? 'textarea' : 'input', { id, value: field.value, disabled: field.readOnly, autocomplete: 'off', oninput: () => set(control.value) });
      if (field.maxLength) control.maxLength = field.maxLength;
    }
    return h('div.field', {}, h('label', { htmlFor: id }, field.label), control);
  });
  return {
    element: h('section.panel.stack', {}, h('h2', {}, 'Form fields'),
      rows.length ? rows : h('p.note', {}, 'This PDF has no fillable fields. Use Sign & add text to write on it instead.')),
    plan: () => ({ fields: fields.length, values: { ...values } }),
    destroy() {},
  };
}
