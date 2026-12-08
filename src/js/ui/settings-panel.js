import { SETTING_DEFS } from '../lib/settings.js';

/** Builds the slider list from SETTING_DEFS and manages the open/closed state of the settings panel. */
export function createSettingsPanel({ settings, panel, container, toggleButton, resetButton, onChange }) {
  const rows = SETTING_DEFS.map(def => (def.options ? buildChoice(def) : buildSlider(def)));

  function buildSlider(def) {
    const id = `setting-${def.key}`;
    const row = document.createElement('div');
    row.className = 'setting';

    const label = document.createElement('label');
    label.htmlFor = id;
    label.textContent = def.label;

    const output = document.createElement('output');
    output.htmlFor = id;

    const input = document.createElement('input');
    Object.assign(input, { id, type: 'range', min: def.min, max: def.max, step: def.step });
    input.addEventListener('input', () => settings.set(def.key, Number.parseFloat(input.value)));

    row.append(label, output, input);
    container.append(row);

    return {
      sync(value) {
        input.value = value;
        output.textContent = def.format(value);
        // Drives the filled part of the slider track (see styles/slider.css).
        input.style.setProperty('--progress', `${((value - def.min) / (def.max - def.min)) * 100}%`);
      }
    };
  }

  // A segmented control built from radio buttons: big touch targets, native keyboard behaviour.
  function buildChoice(def) {
    const group = document.createElement('fieldset');
    group.className = 'choice';
    const legend = document.createElement('legend');
    legend.textContent = def.label;
    group.append(legend);

    const radios = def.options.map(option => {
      const label = document.createElement('label');
      const input = document.createElement('input');
      Object.assign(input, { type: 'radio', name: `setting-${def.key}`, value: option.value });
      input.addEventListener('change', () => settings.set(def.key, option.value));
      const text = document.createElement('span');
      text.textContent = option.label;
      label.append(input, text);
      group.append(label);
      return input;
    });
    container.append(group);

    return {
      sync(value) {
        for (const radio of radios) radio.checked = radio.value === value;
      }
    };
  }

  function sync(values) {
    for (const [index, def] of SETTING_DEFS.entries()) rows[index].sync(values[def.key]);
  }

  settings.subscribe(sync);
  sync(settings.values);
  resetButton.addEventListener('click', () => settings.reset());

  let open = false;
  function setOpen(next) {
    open = next;
    panel.hidden = !open;
    toggleButton.setAttribute('aria-expanded', String(open));
    onChange(open);
  }
  toggleButton.addEventListener('click', () => setOpen(!open));

  return {
    get isOpen() {
      return open;
    },
    close: () => setOpen(false)
  };
}
