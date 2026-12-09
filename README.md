# image-blaster — photo to 3D world, on the web

Live site: **https://westonwhite.github.io/image-blaster/**

Open a Gaussian splat (`.spz`) file in your browser and walk through it in 3D.
Drag to orbit, scroll to zoom, walk or fly with WASD. Files you open stay on
your device; nothing is uploaded anywhere.

It also has a [3D scanner](https://westonwhite.github.io/image-blaster/scanner.html)
that turns plain photos into a printable STL file for 3D printing.

## How to use it

1. Open the site above.
2. Drop a `.spz` (or `.ply`) splat file onto the page, or tap to browse.
3. Walk through the world. Use **Open .spz** (top right) to open another file.

## How to make a 3D world from a photo

This site is the viewer; it does not generate worlds. Generation ran on
[World Labs Marble](https://marble.worldlabs.ai/) — but **Marble is shutting
down on January 8, 2027**. Credit purchases ended December 8, 2026, new
signups are closed, and after January 8 worlds can no longer be created,
opened, or downloaded. The free plan never could export a `.spz` file; that
needed the Standard plan ($20/month).

The successor is World Labs
[Atlas](https://atlas.worldlabs.ai/), a separate product with its own accounts
and API keys, whose code and model weights are planned for open release in
early 2027. Until then, this viewer works with any `.spz` file you already
have, from any source.

Sample `.spz` files to try the viewer with are linked from the
[Spark docs](https://sparkjs.dev/docs/).

## 3D Scanner: photos to printable 3D

The same site also has a scanner at
[https://westonwhite.github.io/image-blaster/scanner.html](https://westonwhite.github.io/image-blaster/scanner.html).
It takes plain photos (JPG/PNG) as input and produces an STL file for 3D
printing, plus a 3D model you can preview first.

- One photo: a free Hugging Face service (TRELLIS) turns a single photo
  into a 3D model. Needs a free Hugging Face key. Free allowance is about
  2 models a day.
- Lots of photos: free phone apps (KIRI Engine, RealityScan, Scaniverse,
  Polycam) build the most accurate copy from 40 to 60 photos.
- Converter: drop any GLB, GLTF, OBJ, or STL file to check it, set its real
  size in millimetres, and download a printable STL. Runs entirely in the
  browser; nothing is uploaded.

The scanner page is a single static file, `app/public/scanner.html`, copied
into the build output by Vite. It uses Three.js and the Hugging Face
@gradio/client library from a CDN.

## What is in this repo

A fork of [neilsonnn/image-blaster](https://github.com/neilsonnn/image-blaster)
(MIT, by Neilson Koerner-Safrata), with these changes so it works as a
website:

- `app/` viewer gains an **open-a-local-.spz** mode: when no worlds are
  bundled, the site shows an upload screen instead of "No worlds found", and
  an **Open .spz** button is always available. Local files are rendered from
  blob URLs; the viewer only loads world assets from the site itself or from
  a file you opened.
- All viewer asset URLs respect the `/image-blaster/` base path, so the site
  works from its GitHub Pages subpath (including the HDRI environment and the
  butterfly assets).
- `app/scripts/copy-worlds.mjs` copies generated `worlds/` assets into the
  build output, so worlds generated later ship with the site. It runs as part
  of `bun run build`.
- The `worlds/` plugin manifest URLs are base-aware too, so a future
  generated world resolves under the subpath.

Everything else — the Claude skills in `.claude/` and the generation scripts
that call World Labs Marble, FAL Hunyuan 3D, and ElevenLabs — is unchanged
from upstream. (Note: Marble shuts down January 8, 2027, so those generation
scripts stop working then. See "How to make a 3D world" above.)

## Develop

```bash
cd app
bun install
bun run dev      # local viewer on http://localhost:5173/image-blaster/
bun run test     # unit tests (note: env.test.ts needs real API keys in .env)
bun run build    # typecheck + production build + copy worlds into dist/
```

## Deploy

The site is GitHub Pages, served from the `gh-pages` branch:

```bash
cd app && bun run build
# push dist/ to the gh-pages branch (orphan, dist contents at branch root)
```

## License

MIT. Original `image-blaster` code copyright (c) 2026 Neilson
Koerner-Safrata; see `LICENSE.md`. Worlds you generate are produced by
third-party APIs — check World Labs' terms for commercial use of generated
worlds.

---

## Original `image-blaster` README (upstream)

Creates 3D environments, SFX, and meshes from a single image using Claude skills, World Labs, and FAL.

Can take you from an image to a fully meshed 3D environment in < 5 minutes, great for jumpstarting 3D work. Go full blast.

### Quickstart

1. Open a Terminal, enter `git clone https://github.com/neilsonnn/image-blaster`
2. Enter the directory with `cd image-blaster`
3. Run `claude` (install with `curl -fsSL https://claude.ai/install.sh | bash`)
4. Say hello to Claude, and give them your API key for [World Labs](https://platform.worldlabs.ai/) and [FAL](https://fal.ai/).
5. Put an image into `input/` directory and ask Claude to `blast it and confirm each step with me`.

### Description

By default `image-blaster` will use your input image to create:

1. 3D models (`.glb`, `.obj`) of all *dynamic* objects
2. Gaussian splat (`.spz`) of the *static* environment,
3. Ambient looping sound and object specific physics SFX (`.mp3`)

### Extensions

You can embed `image-blaster` under the assets of *any game engine, DCC software, or web app*.

1. Unity, Unreal, or Godot game engine
2. Blender, 3DS Max, or Maya or other DCC software
3. Three.js web app or Electron app

### Advanced

IMAGE-BLASTER uses a few generation models:

- `marble-1.1` - World Labs Marble model creates the explorable environment.
- `nano-banana` - default image edit preference for source cleanup, clean plates, and object reference images.
- `gpt-image-2` - alternate image edit provider when the edit skill is asked to prefer it.
- `hunyuan-3d` - Hunyuan 3D model creates 3D object models through FAL.
- `elevenlabs-sfx` - ElevenLabs sound effects model creates ambient and object-specific sounds.

3D model creation supports these Hunyuan parameters:

- `--face-count <40000-1500000>`: target face count. IMAGE-BLASTER defaults to `50000`; Hunyuan's API default is `500000`.
- `--enable-pbr true|false`: enable PBR material generation. Defaults to `true`.
- `--generate-type Normal|LowPoly|Geometry`: `Normal` creates a textured model, `LowPoly` applies polygon reduction, and `Geometry` creates a white geometry-only model. Defaults to `Normal`.
- `--polygon-type triangle|quadrilateral`: polygon type for `LowPoly`. Defaults to `triangle`.

### Examples

- Video game level concepts? `IMAGE-BLAST` it.
- Your childhood bedroom? `IMAGE-BLAST` it.
- Need an environment for a robot? `IMAGE-BLAST` it.
- A film location scout? `IMAGE-BLAST` it.
- An architectural rendering? `IMAGE-BLAST` it.

### Development

- remove `/app` from the `.claudeignore` file to give Claude the ability to change the React viewer.
