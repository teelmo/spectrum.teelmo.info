import { listAudioInputs } from '../audio/engine.js';
import { STORAGE_DEVICE } from '../config.js';
import { readStorage, writeStorage } from '../lib/storage.js';

/** Microphone picker, e.g. to choose a connected display's mic over the iPad's own. Hidden when there is only one input. */
export function createDeviceSelect({ select, onChange }) {
  const group = select.closest('label');
  let selected = readStorage(STORAGE_DEVICE, '');

  async function refresh() {
    const inputs = await listAudioInputs();
    select.replaceChildren(new Option('System default', ''));
    inputs.forEach((input, index) => {
      select.append(new Option(input.label || `Microphone ${index + 1}`, input.deviceId));
    });
    if (!inputs.some(input => input.deviceId === selected)) selected = '';
    select.value = selected;
    group.hidden = inputs.length < 2;
  }

  select.addEventListener('change', () => {
    selected = select.value;
    writeStorage(STORAGE_DEVICE, selected);
    onChange(selected);
  });
  navigator.mediaDevices?.addEventListener?.('devicechange', refresh);

  return {
    refresh,
    get deviceId() {
      return selected;
    }
  };
}
