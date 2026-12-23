---
name: harness-illustrator
description: Automate Adobe Illustrator vector graphics (AI documents, layers, shapes, typography, SVG/PDF/PNG export) via cli-anything-illustrator Windows COM bridge.
---

# Adobe Illustrator CLI Harness

Operate Adobe Illustrator deterministically via `cli-anything-illustrator` (Windows COM `Illustrator.Application`) instead of GUI clicking.

## Command Groups
- `project`: create, open, save AI documents (`project new logo.ai -w 500 -h 500`)
- `layers`: create, toggle visibility, lock/unlock vector layers
- `shapes`: draw rectangles, ellipses, lines, polygons (`shapes rect --x 50 --y 50 --w 200 --h 100`)
- `text`: place and style vector typography (`text add "Brand" --x 100 --y 100 --font "Arial" --size 72`)
- `export`: export `svg`, `pdf`, `png`, `jpeg`, or `ai` (`export svg output.svg`)

## Best Practices
- Prefer SVG export for scalable icons and diagrams; verify rendered output visually before finalizing.
- Keep vector coordinates explicit and pass `--json` for machine-readable status checks.
