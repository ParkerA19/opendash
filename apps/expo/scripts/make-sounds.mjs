/**
 * Makes the short alert sounds the app plays. Nothing is downloaded: each one
 * is a few sine tones with a soft start and a fading end.
 *
 *   node scripts/make-sounds.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";

const RATE = 22050;
const OUT = new URL("../assets/sounds/", import.meta.url);

/** Each note is [start in seconds, length in seconds, pitch in Hz]. */
const SOUNDS = {
  // Three rising notes, twice: a delivery offer with a timer on it.
  offer: {
    volume: 0.8,
    notes: [
      [0, 0.22, 659],
      [0.16, 0.22, 784],
      [0.32, 0.4, 1047],
      [0.8, 0.22, 659],
      [0.96, 0.22, 784],
      [1.12, 0.5, 1047],
    ],
  },
  // A doorbell: a new order in the kitchen.
  order: {
    volume: 0.8,
    notes: [
      [0, 0.55, 880],
      [0.32, 0.9, 659],
    ],
  },
  // One soft pair: a message, or food that is ready.
  update: {
    volume: 0.5,
    notes: [
      [0, 0.2, 784],
      [0.12, 0.35, 988],
    ],
  },
};

function render({ volume, notes }) {
  const seconds = Math.max(...notes.map(([at, length]) => at + length)) + 0.05;
  const mix = new Float64Array(Math.ceil(seconds * RATE));
  for (const [at, length, pitch] of notes) {
    const first = Math.round(at * RATE);
    const count = Math.round(length * RATE);
    for (let i = 0; i < count; i++) {
      const t = i / RATE;
      const attack = Math.min(1, t / 0.012);
      const decay = Math.exp((-4 * t) / length);
      const release = Math.min(1, (count - i) / (0.02 * RATE));
      // A little of the octave above lets it carry on a small speaker.
      const wave =
        Math.sin(2 * Math.PI * pitch * t) +
        0.25 * Math.sin(4 * Math.PI * pitch * t);
      mix[first + i] += wave * attack * decay * release;
    }
  }
  const peak = mix.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
  return mix.map((v) => (v / peak) * volume);
}

/** Wraps the samples in a 16-bit mono WAV file. */
function wav(samples) {
  const bytes = samples.length * 2;
  const file = Buffer.alloc(44 + bytes);
  file.write("RIFF", 0);
  file.writeUInt32LE(36 + bytes, 4);
  file.write("WAVEfmt ", 8);
  file.writeUInt32LE(16, 16);
  file.writeUInt16LE(1, 20);
  file.writeUInt16LE(1, 22);
  file.writeUInt32LE(RATE, 24);
  file.writeUInt32LE(RATE * 2, 28);
  file.writeUInt16LE(2, 32);
  file.writeUInt16LE(16, 34);
  file.write("data", 36);
  file.writeUInt32LE(bytes, 40);
  samples.forEach((v, i) =>
    file.writeInt16LE(Math.round(v * 32767), 44 + i * 2),
  );
  return file;
}

mkdirSync(OUT, { recursive: true });
for (const [name, sound] of Object.entries(SOUNDS)) {
  writeFileSync(new URL(`${name}.wav`, OUT), wav(render(sound)));
}
