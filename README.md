# Halide film camera

A physics-based film camera that runs entirely on your phone. Install it as an app to get the live viewfinder.

## Put it online (HTTPS is required for the camera)
- Netlify Drop: open https://app.netlify.com/drop and drop this folder.
- GitHub Pages: upload these files to a repository, then turn on Settings > Pages.
- Testing on a computer: run `python3 -m http.server` in this folder and open http://localhost:8000

## Install on Android
Open the site in Chrome, open the ⋮ menu and choose **Install app** (or **Add to Home screen**).

## Files
- index.html: the interface
- js/engine.js: the GPU crystal simulation, halation and the TIFF writer
- js/micro.js: the grain microscope
- js/app.js: the camera, darkroom, light table and export
- raw/: the LibRaw WebAssembly decoder (ISC license)
