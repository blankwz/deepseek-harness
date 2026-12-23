---
name: harness-photoshop
description: Automate Adobe Photoshop (PSD creation, layers, text, filters, and PNG/JPEG/WebP export) via cli-anything-photoshop Windows COM bridge.
---

# Adobe Photoshop CLI Harness

Operate Adobe Photoshop deterministically via `cli-anything-photoshop` (Windows COM `Photoshop.Application`) instead of GUI clicking.

## Command Groups
- `project`: create, open, save PSD documents (`project new banner.psd -w 1920 -h 1080`)
- `document`: canvas size, resolution, color mode
- `layer`: add, rename, toggle visibility, opacity, blend modes
- `selection`: select all, feather, invert, expand
- `image`: crop, rotate, flip, resize
- `text`: add and style text layers (`text add --content "Title" --font "Arial" --size 72`)
- `filter`: apply Photoshop filters
- `export`: export `png`, `jpeg`, `webp`, or `psd` (`export png --output result.png`)

## Best Practices
- Confirm canvas dimensions, text copy, and export format with `render_a2ui` before running multi-layer batch jobs.
- Pass `--json` when chaining commands so layer IDs and export paths remain deterministic.
