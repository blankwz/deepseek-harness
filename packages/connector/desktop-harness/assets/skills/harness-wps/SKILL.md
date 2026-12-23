---
name: harness-wps
description: Automate WPS Office and Microsoft Office (Word, Excel, PowerPoint) via cli-anything-wps COM commands and the bundled JSON-driven pptengine (desktop_harness_render_ppt) with built-in WPS COM pitfall guards.
---

# WPS / Microsoft Office Harness & JSON PPT Engine

## 1. JSON-Driven Presentation Workflow (`desktop_harness_render_ppt`)

Prefer the bundled `desktop_harness_render_ppt` tool over hand-coding low-level `python-pptx` coordinates when creating structured decks on Windows.

### Step-by-Step Flow
1. If user preferences (theme, audience, slide structure) are open, present a quick `render_a2ui` confirmation card with `ChoicePicker` for theme (`academic_blue`, `emerald_green`, `crimson_red`, `slate_dark`) and confirm the slide outline.
2. Write a `slides.json` file in the workspace using the schema below.
3. Run `desktop_harness_render_ppt(specPath, outputPath, dryRun: true)` to validate JSON schema and backend readiness.
4. Run `desktop_harness_render_ppt(specPath, outputPath, exportPdf: true)` to generate `.pptx` and sibling `.pdf`.
5. Inspect `overflowWarnings` in the JSON output and call `document_render` on key slides to visually verify layout quality.

### `slides.json` Schema
```json
{
  "theme": "academic_blue",
  "slides": [
    { "type": "cover", "title": "Main Title", "subtitle": "Subtitle", "meta": "Author | 2026" },
    { "type": "section", "title": "01 Architecture", "subtitle": "Section summary" },
    { "type": "content", "title": "Key Points", "bullets": ["Point A", "Point B"] },
    {
      "type": "two_column",
      "title": "Comparison",
      "left": { "title": "Option A", "bullets": ["Pro 1", "Pro 2"] },
      "right": { "title": "Option B", "bullets": ["Pro 1", "Pro 2"] }
    },
    {
      "type": "cards_2x3",
      "title": "Core Modules",
      "cards": [{ "title": "Module 1", "body": "Description" }]
    },
    {
      "type": "table",
      "title": "Benchmark",
      "columns": ["Metric", "Before", "After"],
      "rows": [["Latency", "420ms", "95ms"]]
    },
    {
      "type": "timeline_horiz",
      "title": "Roadmap",
      "steps": [{ "label": "Phase 1", "detail": "MVP" }]
    },
    {
      "type": "kpi_row",
      "title": "Q4 Highlights",
      "metrics": [
        { "label": "Revenue", "value": "$4.2M", "delta": "+18% YoY" },
        { "label": "Latency", "value": "95ms", "delta": "-77% vs Q3" }
      ],
      "notes": "Highlight latency reduction first."
    },
    {
      "type": "bar_chart",
      "title": "Quarterly Growth",
      "unit": "%",
      "series": [
        { "label": "Q1", "value": 12 },
        { "label": "Q2", "value": 19 },
        { "label": "Q3", "value": 28 },
        { "label": "Q4", "value": 36 }
      ],
      "bullets": ["Consistent quarter-over-quarter acceleration"]
    },
    { "type": "tagline_bar", "title": "Summary", "tagline": "One-line takeaway", "body": "Supporting note" }
  ]
}
```
Supported slide types (12): `cover`, `section`, `content`, `two_column`, `cards_2x3`, `cards_1x4_info`, `kpi_row`, `bar_chart`, `table`, `timeline_horiz`, `tagline_bar`, `image`.
Every slide supports an optional `"notes"` field for speaker notes; `imagePath` resolves relative to the `slides.json` directory first.

### A2UI Pre-Render Confirmation Card Template
When user preferences are open, call `render_a2ui` before running `desktop_harness_render_ppt`:
```json
{
  "surfaceId": "ppt-plan-confirm",
  "title": "Confirm Presentation Plan",
  "components": [
    { "id": "root", "component": "Column", "children": ["theme", "pdf", "confirm"] },
    {
      "id": "theme",
      "component": "ChoicePicker",
      "label": "Visual Theme",
      "value": { "@path": "/theme" },
      "options": [
        { "label": "Academic Blue", "value": "academic_blue" },
        { "label": "Emerald Green", "value": "emerald_green" },
        { "label": "Crimson Red", "value": "crimson_red" },
        { "label": "Slate Dark", "value": "slate_dark" }
      ]
    },
    { "id": "pdf", "component": "CheckBox", "label": "Export sibling PDF for visual verification", "value": { "@path": "/exportPdf" } },
    { "id": "confirm", "component": "Button", "label": "Render Presentation", "variant": "primary", "action": "render_ppt_confirmed" }
  ],
  "dataModel": { "theme": "academic_blue", "exportPdf": true }
}
```

## 2. Direct `cli-anything-wps` CLI Commands (when installed on PATH)
- Writer (Word): `cli-anything-wps document new --type writer --name "report"`
- Calc (Excel): `cli-anything-wps document new --type calc --name "sheet"`
- Impress (PPT): `cli-anything-wps document new --type impress --name "deck"`
- Export: `cli-anything-wps export render output.pptx -p pptx`

## 3. Built-in WPS COM Pitfall Guards (Reference when writing custom COM scripts)
1. Always pass absolute normalized paths to `SaveAs` (relative paths fail silently in WPS).
2. Use integer `MsoTriState` (`-1` / `0`) for `Bold`, `WordWrap`, `Visible` instead of Python `False`.
3. Set `TextFrame.WordWrap = -1` before setting text and paragraph alignment.
4. Explicitly set `Font.NameFarEast = "Microsoft YaHei"` alongside `Font.Name` to prevent CJK tofu boxes.
5. Always close the presentation and call `app.Quit()` inside a `finally` block so background WPS processes do not leak.
