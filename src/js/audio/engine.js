import { FFT_SIZE } from '../config.js';

/**
 * Owns the microphone stream and the Web Audio graph (mic -> analyser).
 * The analyser is deliberately *not* connected to the speakers: no playback, no feedback.
 * Smoothing is done in dsp/spectrum.js (frame-rate independent), so the analyser's own is off.
 */
export class AudioEngine {
  #ctx = null;
  #stream = null;
  #source = null;
  #analyser = null;
  #data = null;

  /** Called when the stream stops by itself (device unplugged, system interruption). */
  onEnded = () => {};

  get running() {
    return this.#analyser !== null;
  }

  get binCount() {
    return this.#analyser?.frequencyBinCount ?? 0;
  }

  /** Number of FFT bins that lie below `frequency` (Hz), so the top of the display can be capped. */
  binsBelow(frequency) {
    if (!this.#analyser) return 0;
    const bins = this.#analyser.frequencyBinCount;
    return Math.max(1, Math.min(bins, Math.round((frequency / (this.#ctx.sampleRate / 2)) * bins)));
  }

  async start(deviceId) {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access needs a secure (https) connection.');
    }

    // Create + resume the context synchronously, inside the user gesture: iOS refuses to start audio otherwise.
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioContextClass();
    ctx.resume();

    try {
      // Browser voice processing would flatten and gate the very signal we want to see.
      const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
      if (deviceId) audio.deviceId = { ideal: deviceId };
      const stream = await navigator.mediaDevices.getUserMedia({ audio, video: false });

      const analyser = ctx.createAnalyser();
      analyser.fftSize = FFT_SIZE;
      analyser.smoothingTimeConstant = 0;
      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);

      for (const track of stream.getAudioTracks()) {
        track.addEventListener('ended', () => this.#handleEnded());
      }

      this.#ctx = ctx;
      this.#stream = stream;
      this.#source = source;
      this.#analyser = analyser;
      this.#data = new Uint8Array(analyser.frequencyBinCount);
    } catch (error) {
      ctx.close();
      throw error;
    }
  }

  stop() {
    this.#source?.disconnect();
    for (const track of this.#stream?.getTracks() ?? []) track.stop();
    this.#ctx?.close();
    this.#ctx = this.#stream = this.#source = this.#analyser = this.#data = null;
  }

  /** Re-activates audio after iOS suspends it (tab switch, lock screen, call). */
  resume() {
    if (this.#ctx && this.#ctx.state !== 'running') this.#ctx.resume().catch(() => {});
  }

  /** Returns the latest unsmoothed spectrum (0-255 per bin, dB scaled). The array is reused between calls. */
  read() {
    if (!this.#analyser) return null;
    this.#analyser.getByteFrequencyData(this.#data);
    return this.#data;
  }

  #handleEnded() {
    if (!this.running) return;
    this.stop();
    this.onEnded();
  }
}

/** Lists audio inputs. Labels are only available once microphone permission has been granted. */
export async function listAudioInputs() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter(d => d.kind === 'audioinput' && d.deviceId);
}
