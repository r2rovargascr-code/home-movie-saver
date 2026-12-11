# Home Movie Saver

Turn home-video DVDs into MP4 files in the browser. No install, no upload: the conversion runs on the user's own computer with FFmpeg compiled to WebAssembly (ffmpeg.wasm).

- `index.html`: welcome page (pitch video, how it works, pricing)
- `app/`: the converter
- `public/sample/`: 20-second sample disc used by "Try a sample disc"
- `public/download/Sample-Home-Video-Disc.iso`: sample DVD disc image

Premium (Windows desktop app): https://github.com/r2rovargascr-code/home-movie-saver-desktop

Home recordings only. Copy-protected discs are detected and refused.

## Develop

    npm install
    npm run dev

Deployed on Netlify (`npm run build`, publish `dist`).

ISM 4421 Final Project, Florida Atlantic University.
