# PortaSound JS

![PortaSound JS](public/images/og-preview.png)

A browser-based FM synthesizer (powered by `ymfm` via WebAssembly/AudioWorklet) and Web MIDI SysEx editor for classic Yamaha PortaSound and PortaTone keyboards.

Hosted at https://portasound.pages.dev.

## Supported Models

- **Yamaha PSS-140** – YM2413 (OPLL), 100 factory ROM voices with HD6301 CPU FX
- **Yamaha PSS-170/270** – YM2413 (OPLL), 100 factory ROM voices with dual-voice layering and CPU FX
- **Yamaha PSS-480/580/680/780** – YM3420 (OPU), 100 factory ROM voices + hardware SysEx
- **Yamaha DSR-1000/2000** – YM2414 (OPZ), 40 factory ROM voices + hardware SysEx

## Features

- Real-time FM synthesis with Stereo Symphonic chorus, Unison detune, linear Portamento, and on-screen/MIDI keyboard play
- Multitimbral demo player (including ROM-extracted PSS-170/270 and PSS-480 demos) with drag-and-drop `.mid` and `.syx` support
- Compact shareable URL parameters for any model, preset, custom patch, and FX state, plus local preset saving and `.syx` export/import
- Built-in audio works in any modern browser; optional hardware SysEx uses the Web MIDI API (Chrome/Edge/Opera)

## Development

```sh
npm install
npm run dev
npm test
```
