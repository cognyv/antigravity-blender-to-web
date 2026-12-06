# Antigravity Blender to Web (`antigravity-blender-to-web`)

**Take a heavy, procedurally shaded Blender model to a live interactive WebGL showcase — and keep it looking like the Blender render.**

[![Live Showcase](https://img.shields.io/badge/Live_Showcase-Aethel--X1-00d4ff?style=for-the-badge)](https://antigravity-blender-to-web.vercel.app)
[![Interactive Story](https://img.shields.io/badge/Archify-Story_Stage-8b5cf6?style=for-the-badge)](https://antigravity-blender-to-web.vercel.app/archify/story.html)
[![Code Analysis Atlas](https://img.shields.io/badge/Archify-Code_Analysis_Atlas-10b981?style=for-the-badge)](https://antigravity-blender-to-web.vercel.app/archify/analysis.html)

---

## Live Aethel-X1 Showcase

- **3D Jet Engine Showcase:** https://antigravity-blender-to-web.vercel.app/
- **Interactive Archify Story Stage:** https://antigravity-blender-to-web.vercel.app/archify/story.html
- **Archify Code Analysis Atlas:** https://antigravity-blender-to-web.vercel.app/archify/analysis.html

### Aethel-X1 Shipped Metrics

| Variant / Asset | Triangles | Draw Calls | Bundle Size | Notes |
|---|---:|---:|---:|---|
| **Blender Source** | 601K+ | — | `.blend` | Procedural shaders, 6 sections |
| **`heavy.glb` (Desktop)** | 419,695 | 9 | 19.2 MB (18.30 MiB) | Meshopt + WebP + `_PARTCOLOR` + AO (`COLOR_0`) |
| **`light.glb` (Mobile / Low-Spec)** | 161,306 | 9 | 7.04 MiB | Automatic fallback when `< 8` cores or `< 8 GB` RAM |
| **`nozzle_anim.glb`** | — | — | 4.52 MiB | 58-bone skinned 18-petal variable nozzle |
| **Hero Film (`play_1080.mp4` / `play_720.mp4`)** | — | — | 11.83 MB / 3.90 MB | 48 kHz stereo test-cell AAC soundtrack |

---

## Pipeline Story Choreography (Archify)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/archify/story-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="docs/archify/story-light.svg">
  <img alt="antigravity-blender-to-web Pipeline Story Choreography" src="docs/archify/story-light.svg">
</picture>

> Interactive version with step scrubbing and source code excerpts: **[Open Story Stage](https://antigravity-blender-to-web.vercel.app/archify/story.html)**

---

## Code Analysis Atlas (Archify)

[![Archify Code Analysis Atlas](docs/archify/particle-tree-dark.png)](https://antigravity-blender-to-web.vercel.app/archify/analysis.html)

> Explore the interactive module coupling map, cyclomatic complexity distribution, and findings: **[Open Code Analysis Atlas](https://antigravity-blender-to-web.vercel.app/archify/analysis.html)**

---

## What It Does

- **Measures the model section by section**, so triangle budgets are decided from numbers (`scripts/measure_sections.py`).
- **Cuts only what cannot be seen**: ray-culls hidden faces, removes loose sub-1.5 mm debris, and preserves bolts and silhouettes (`scripts/build_web_glb.py`).
- **Bakes Principled PBR + AO** into textures and `COLOR_0`, tags every source part with `_PARTCOLOR`, and compresses with Meshopt + WebP (`scripts/gltf_tools.mjs`, `scripts/finish.py`).
- **Exports skinned mechanisms & test-cell audio**: 58-bone skinned nozzle (`scripts/build_nozzle_anim.py`) and deterministic 48 kHz stereo audio (`scripts/make_sound.py`).
- **Proves the export**: re-imports decoded GLBs into a fresh Blender scene and renders side-by-side comparisons (`scripts/proof.py`).
- **Adaptive Three.js showcase (`demo/`)**: 1080p/720p hero film, 4 inspection modes (`Metal`, `Parts`, `Clay`, `Thermal`), 58-bone nozzle mixer, 6-section scroll teardown, and automatic `light.glb` fallback.

---

## Quickstart

### Prerequisites

| Tool | Requirement |
|---|---|
| [Blender](https://www.blender.org/download/) | 5.x (Cycles GPU recommended for baking) |
| [Node.js](https://nodejs.org/) | 20+ (for `gltf_tools.mjs` and `demo/`) |
| Python | 3.10+ with `pillow`, `numpy`, `scipy` |
| `ffmpeg` | For hero film & poster extraction |

### Install Skill Dependencies

```bash
cd scripts
npm install
```

### Run the Aethel-X1 Demo Locally

```bash
cd demo
npm install
npm run dev
```

### Run the Cut-Down Pipeline on Your Own `.blend`

```bash
blender -b model.blend --factory-startup -P scripts/measure_sections.py -- measure.json
# Copy web.example.json to web.json beside your model and set collections + triangle budgets
blender -b model.blend --factory-startup -P scripts/build_web_glb.py -- web.json --tag heavy
blender -b model.blend --factory-startup -P scripts/build_web_glb.py -- web.json --tag light --scale 0.3 --px 1024 --normals 0
python scripts/finish.py web.json --source model.blend
```

---

## Repository Structure

| Path | Purpose |
|---|---|
| `SKILL.md` / `AGENTS.md` | Agent skill instructions and checklist |
| `scripts/` | Blender cut-down, 58-bone nozzle export, 48 kHz audio synth, Meshopt/WebP tools, and fresh-import proof |
| `references/` | Workflow, heavy-model guide, page patterns, mistakes, and prompts |
| `demo/` | Vite + Three.js Aethel-X1 showcase (deployed to Vercel) |
| `docs/archify/` | Source-backed Archify diagrams, Story Choreography SVGs, and Atlas preview |
| `web.example.json` | Contract between the Blender pipeline and web runtime |
