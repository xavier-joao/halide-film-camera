# Halide

Film emulation that models the photographic process instead of applying a look on top of a digital image. Grain, tonal response and halation come out of a simulation of silver halide crystals on a 35 mm frame, run on the GPU in the browser.

Live: https://xavier-joao.github.io/halide-film-camera/

## Features

- Camera with live preview of the developed image, spot metering and exposure lock
- Import of DNG and most camera RAW formats, decoded on-device with LibRaw (WebAssembly)
- Four stocks: a tungsten-balanced color negative without anti-halation backing, two daylight color stocks, and a panchromatic black and white
- Post-capture control of exposure, scene illuminant, crystal count, anti-halation backing and scan settings
- Local library of frames (IndexedDB), with re-development of new copies from the original negative
- Microscope view that renders individual crystals for a 30 µm area of the negative
- Export to JPEG or 32-bit float TIFF
- Installable as a PWA and usable offline

## Model

Input is converted to scene-linear RGB. RAW files are read from 2x2 Bayer blocks without demosaicing, denoising or sharpening. JPEG input is linearized from sRGB.

1. **Spectral sensitivity.** Linear RGB is projected onto blue-, green- and red-sensitive layers through a 3x3 matrix with some overlap between layers. The stock's color balance and the selected scene illuminant are applied as per-layer gains.
2. **Halation.** Light that passes through the emulsion reflects off the film base and re-exposes it. This is modeled as a point spread function with a 0.22 mm core and a wider tail, scaled to the frame size, and weighted strongly toward the red layer. With the backing enabled, the reflected fraction drops by roughly two orders of magnitude.
3. **Crystal population.** Every pixel corresponds to a fixed area of a 36 x 24 mm frame. The number of crystals in that area comes from the total crystal count of the stock, which is 14.7 billion for the finest one. Crystal sizes follow a log-normal distribution (σ = 1.0 in log area), discretized into five classes. Silver mass is held constant, so lower counts mean larger and faster crystals.
4. **Exposure.** Photon arrivals at each crystal are Poisson-distributed, with a mean proportional to exposure times crystal area. A crystal becomes developable after absorbing four photons, and a small fraction develops spontaneously as fog.
5. **Development.** The number of developed crystals in each pixel and size class is drawn from the binomial distribution implied by step 4. Counts below 30 are sampled exactly and larger counts use a normal approximation. Grain is simply the variance of this draw.
6. **Density and scan.** Optical density is proportional to the developed silver area. The negative is inverted through a print-like curve whose black and white points come from the expected density at fixed exposures, so metering at box speed produces a correctly exposed scan.

The per-pixel draw has the same distribution as simulating every crystal independently, which keeps a full frame within one GPU pass. The microscope view does simulate crystals one at a time, using the same exposure and halation inputs.

## Running locally

The project has no build step. Browsers only allow camera access over HTTPS or on localhost, so serve the directory from either:

```sh
python3 -m http.server 8000
```

Then open http://localhost:8000.

## Structure

| Path | Contents |
| --- | --- |
| `index.html` | Interface and styles |
| `js/engine.js` | WebGL2 simulation, halation, metering, TIFF writer |
| `js/micro.js` | Per-crystal microscope renderer |
| `js/app.js` | Camera, darkroom, library, export |
| `raw/` | LibRaw WebAssembly build |
| `sw.js`, `manifest.webmanifest` | Offline support and installation |

## Requirements

WebGL2. Exporting a 32-bit TIFF also requires `EXT_color_buffer_float`.

## Limitations

- Browsers cannot capture RAW from the camera, so frames taken in the app start from the device's processed image. For RAW input, capture DNG with the system camera and import it.
- Dye cloud diffusion and inter-layer chemical effects (DIR couplers) are not modeled.
- The crystal model treats crystals as independent and does not account for spatial clustering in the emulsion.

## License

MIT, see [LICENSE](LICENSE). This does not cover the files in `raw/`.

## Third-party

RAW decoding uses [LibRaw](https://www.libraw.org/) through [libraw-wasm](https://www.npmjs.com/package/libraw-wasm), which is distributed under its own license.
