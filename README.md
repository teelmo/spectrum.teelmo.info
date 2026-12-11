# spectrum.teelmo.info

A full screen, live audio spectrum analyser. It listens through the device microphone (or any connected input, e.g. a display's built-in mic) and draws mirrored frequency bars. Made to be left running on an iPad.

**Live**: https://spectrum.teelmo.info

## Tech stack

- [Vite](https://vitejs.dev/), plain ES modules (no framework), Web Audio `AnalyserNode` + canvas
- [Biome](https://biomejs.dev/) for formatting/linting
- Modern CSS: native nesting, design tokens in `src/styles/tokens.css`

## Structure

```
index.html            entry, markup
public/               manifest + icons, copied as-is
scripts/              generate-icons.mjs (npm run icons)
src/js/
  main.js             wires everything together
  config.js           fixed tuning constants (FFT size, peak fall rate, ...)
  audio/engine.js     microphone stream + Web Audio graph, input listing
  dsp/spectrum.js     FFT bins -> bars: log mapping, smoothing, peaks
  dsp/tempo.js        beat and tempo tracking, shared by the styles
  render/renderer.js  canvas drawing (hi-dpi aware), wave + bars styles
  render/orb.js       the orb style (face mesh, music-driven effects, painter's algorithm)
  render/led.js       the LED style (segment grid, sprites, reflection)
  render/van.js       the van style (camper van, road, rainbow trail)
  render/goo.js       the goo style (a bouncy jelly blob character)
  lib/                settings store (schema drives the panel), storage, platform checks
  ui/                 settings panel, device picker, full screen, wake lock, auto-hiding controls
src/styles/           tokens, base, stage, intro, ui, slider
```

Six visual styles. Wave and Bars share one palette (cyan, blue, violet, magenta, defined as `--color-spectrum-*-rgb` tokens in `src/styles/tokens.css` and read by the renderer): both mirrored left/right with bass in the middle: **Wave** (default; isolated, rounded lobes drawn with curved ripple strands that drift outward; the lobe heights are the real spectrum, the ripples are decoration) and **Bars**. **Orb** is a psychedelic wireframe head. In silence it is a lit human face, swaying gently. The spectrum is split into six groups and each group is randomly given a different effect (lumps, twist, ripples, spikes, stretch and squash, melt, flower folds, colour burst, tunnel trails), reshuffled every 16 to 30 seconds with a crossfade, so it is music driven without being a spectrum in order. Spikes are born and die at random, each with its own direction, height, width, sharpness and lifetime. The bass is tracked for beats and tempo (`src/js/dsp/tempo.js`, run once in the spectrum processor and shared by every style; Bars swell and flash and LED columns swell with a flaring glow and a flashing bezel on each beat): every beat pulses the head, nudges the spin, pushes the trails outward and shoots a burst of spikes; the first beat of each bar steps the colours round; with a steady tempo the head nods in time and the effects are reshuffled on a bar line. Loud music melts the face into abstract forms; when it gets quiet the face comes back. It draws its own trail feedback instead of clearing the canvas, and deliberately ignores the system's reduced-motion setting, so the glow looks the same on every device (`src/js/render/orb.js`). **Van** ("Epic Van" in the settings) is a retro camper van on a psychedelic night road, made in honour of a friend with a camper van (his name goes on the side: `VAN_NAME` in `src/js/config.js`). While it is quiet the van is parked and asleep (pop-top shut, lamp on, Zzz); music wakes it up: the pop-top rises, the paint cycles colours, the wheels turn and the road scrolls at the tempo, the body bounces on every beat, the windows are equalisers (bass at the back), the roof speakers thump, and a rainbow trail and coloured exhaust puffs stream out behind The Epic extras: the driver wears a trucker cap and sunglasses and nods to every beat (and is slumped asleep when it is quiet), hot-rod flames lick back from the front and roar with the bass, a mirror ball with sweeping beams rises from the pop-top, and the van speaks in a bubble: "I'M UP! I'M UP!" when it wakes and then a daft line every nine seconds, shuffled so none repeats until all have been said (`JOKES` in `van.js`: about the van, France and Spain, paella, rugby and not football, the family, photography and Canva) (`src/js/render/van.js`). A style can be preselected with the URL hash, for example `https://spectrum.teelmo.info#van` (also `#wave`, `#bars`, `#orb`, `#led`); the hash follows the chosen style. **Goo** is an original character: a big bouncy blob of jelly with a face and a glowing antenna. Its body outline is the spectrum itself (the bass bulges its sides, the treble crowns its top), it has stubby legs (that crouch and spring) and noodly arms (that swing up on each beat and flail with the mids), it hops on every beat (now and then, mostly on the first beat of a bar, it does a full somersault) and squashes when it lands, flings droplets that bounce on the floor, is properly gloopy (sticky strings with beads of goo stretch between its feet and the floor while it is in the air, drips slide off it and splat on the floor, it moves like an inflatable air dancer: it stays planted on the floor with a tall tube-like body, its body is a bendable spine planted at the base: a wave runs up it, so in gusts that come and go, and harder on every beat, the head swings far over from side to side and sometimes right over, upside down; the face, antenna and drips follow the bend, and the arms are an extension of the body (they hang from the spine's own lean and carry on its curve a moment late, so they move with it instead of flailing), (`HOPS` in `goo.js` brings back the hopping and flipping version), the body keeps its capsule shape and stretches along its length instead of getting lumpy (longer and thinner with the bass and the beat, with a very slight wobble): every point of its outline is a spring tied to its neighbours, so landings, take-offs, sideways pushes and beats send ripples travelling round it, its face slides about on it, and its long arms and legs are floppy tubes with one slow wave running along them), lights up the floor panels (an equaliser with the bass in the middle, a checkerboard flash on each beat and a ring of light sent out by every landing), changes colour and dances to a new spot on each bar, its eyes wander and bulge with the bass, its eyebrows rise with the treble and its mouth opens with the loudness; in silence it wobbles and hops now and then (`src/js/render/goo.js`). **LED** is a desk-style LED display: columns of stacked segments coloured by height (green at the bottom to yellow at the top) with hot centres, peak-hold segments and a table reflection; Resolution sets the number of columns (`src/js/render/led.js`).

User-adjustable settings (style, resolution, height, noise floor, sensitivity, treble boost, smoothing, low cut) are defined once in `src/js/lib/settings.js`; the sliders are generated from that list and persisted in `localStorage`.

## iPad / touch notes

- **True full screen**: in Safari the Full screen button uses the Fullscreen API. For no browser UI at all, use Share > *Add to Home Screen* and launch from the icon (standalone mode, translucent status bar, safe areas respected).
- Tap the visualiser to show/hide the controls; they also fade out by themselves after a few seconds of listening.
- The screen is kept awake while listening (Screen Wake Lock, iOS 16.4+).
- Settings are saved in the browser. Retuning the defaults of the signal settings (noise floor, sensitivity, treble boost, smoothing, low cut) is done by bumping `SETTINGS_VERSION` in `src/js/config.js`: saved browsers then pick up the new values once, and keep style, colours, resolution and height.
- The display covers about 20 Hz to 16 kHz (`MAX_FREQUENCY` in `src/js/config.js`); music through a mic has almost nothing above that, so those bars would always sit dead.
- Colours switches every style between **Glow** (vivid, as designed) and **Pastel** (colours mixed halfway towards white; helpers in `src/js/lib/colors.js`).
- Treble boost gives the higher bands extra gain (real sound loses energy towards the highs), so high notes show up in every style. It only scales what is above the noise floor, so silence stays silent.
- Echo cancellation, noise suppression and auto gain are switched off for the mic, so the analyser sees the real signal.
- Microphone access requires https.

## Development

```
npm install
npm start
```

Opens at http://localhost:8080.

## Build

```
npm run build        # outputs dist/
npm run lint         # biome check
```

## Deploy

```
npm run push            # push to GitHub
npm run sync-prod       # pull the latest commit on the teelmo.info server
```

`sync-prod` pulls the repo directly on the server, which serves `dist/` as-is (no build step there), so `dist/` is committed, like in david.teelmo.info.

## Rights of usage

Contact Teemo Tebest.
