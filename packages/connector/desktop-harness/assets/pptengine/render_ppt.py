#!/usr/bin/env python3
"""Path-agnostic, dual-engine JSON-driven PPT rendering engine for DSH.

Inspired by yb2460/harness-anything pptengine:
- Declarative slides.json input -> element-type routing -> native COM or python-pptx output.
- Self-generated PIL gradient banners and backgrounds (no external image hosts).
- Built-in mitigations for WPS COM pitfalls (absolute SaveAs paths, integer RGB,
  CJK font fallback, safe Bold assignment, WordWrap/alignment ordering, explicit COM cleanup).
- Optional PyMuPDF text-overflow check when exporting PDF.
"""

from __future__ import annotations

import argparse
import json
import os
import signal
import sys
import tempfile
from pathlib import Path
from typing import Any

THEMES: dict[str, dict[str, str]] = {
    "academic_blue": {
        "primary": "#004098",
        "secondary": "#1E6BD6",
        "accent": "#0EA5E9",
        "bg": "#F8FAFC",
        "surface": "#FFFFFF",
        "text": "#0F172A",
        "muted": "#475569",
        "border": "#CBD5E1",
        "font": "Microsoft YaHei",
    },
    "emerald_green": {
        "primary": "#006B3F",
        "secondary": "#0D9488",
        "accent": "#10B981",
        "bg": "#F6FBF9",
        "surface": "#FFFFFF",
        "text": "#0F172A",
        "muted": "#475569",
        "border": "#CBD5E1",
        "font": "Microsoft YaHei",
    },
    "crimson_red": {
        "primary": "#8B0012",
        "secondary": "#B91C1C",
        "accent": "#E11D48",
        "bg": "#FDF8F8",
        "surface": "#FFFFFF",
        "text": "#1E293B",
        "muted": "#475569",
        "border": "#E2E8F0",
        "font": "Microsoft YaHei",
    },
    "slate_dark": {
        "primary": "#1E293B",
        "secondary": "#334155",
        "accent": "#38BDF8",
        "bg": "#0F172A",
        "surface": "#1E293B",
        "text": "#F8FAFC",
        "muted": "#94A3B8",
        "border": "#334155",
        "font": "Microsoft YaHei",
    },
}

SUPPORTED_LAYOUTS = {
    "cover",
    "section",
    "content",
    "two_column",
    "cards_2x3",
    "cards_1x4_info",
    "kpi_row",
    "bar_chart",
    "table",
    "timeline_horiz",
    "tagline_bar",
    "image",
}

SLIDE_W_PT = 960.0  # 13.333 in * 72 pt/in (16:9 widescreen)
SLIDE_H_PT = 540.0  # 7.5 in * 72 pt/in


def hex_to_rgb(hex_color: str) -> tuple[int, int, int]:
    cleaned = hex_color.strip().lstrip("#")
    if len(cleaned) != 6:
        return (0, 64, 152)
    return (int(cleaned[0:2], 16), int(cleaned[2:4], 16), int(cleaned[4:6], 16))


def rgb_to_ole(rgb: tuple[int, int, int]) -> int:
    """Convert (R, G, B) tuple to Windows OLE BGR integer."""
    r, g, b = rgb
    return r + (g << 8) + (b << 16)


def resolve_theme(spec: dict[str, Any]) -> dict[str, str]:
    theme_name = spec.get("theme", "academic_blue")
    base = dict(THEMES.get(theme_name, THEMES["academic_blue"]))
    overrides = spec.get("themeOverrides")
    if isinstance(overrides, dict):
        for k, v in overrides.items():
            if k in base and isinstance(v, str) and v.strip():
                base[k] = v.strip()
    return base


def validate_spec(spec: Any) -> list[str]:
    errors: list[str] = []
    if not isinstance(spec, dict):
        return ["Root JSON value must be an object."]
    slides = spec.get("slides")
    if not isinstance(slides, list) or len(slides) == 0:
        errors.append("'slides' must be a non-empty array.")
        return errors
    for idx, slide in enumerate(slides, start=1):
        if not isinstance(slide, dict):
            errors.append(f"Slide {idx} must be an object.")
            continue
        layout = slide.get("type", "content")
        if layout not in SUPPORTED_LAYOUTS:
            errors.append(
                f"Slide {idx} has unsupported type '{layout}'. Supported: {sorted(SUPPORTED_LAYOUTS)}"
            )
            continue
        if layout == "table":
            cols = slide.get("columns")
            if not isinstance(cols, list) or len(cols) == 0:
                errors.append(f"Slide {idx} (table) requires a non-empty 'columns' array.")
        elif layout in ("cards_2x3", "cards_1x4_info"):
            cards = slide.get("cards")
            if not isinstance(cards, list) or len(cards) == 0:
                errors.append(f"Slide {idx} ({layout}) requires a non-empty 'cards' array.")
        elif layout == "timeline_horiz":
            steps = slide.get("steps")
            if not isinstance(steps, list) or len(steps) == 0:
                errors.append(f"Slide {idx} (timeline_horiz) requires a non-empty 'steps' array.")
        elif layout == "image":
            img_path = slide.get("imagePath")
            if not isinstance(img_path, str) or not img_path.strip():
                errors.append(f"Slide {idx} (image) requires a non-empty 'imagePath' string.")
        elif layout == "kpi_row":
            metrics = slide.get("metrics")
            if not isinstance(metrics, list) or len(metrics) == 0:
                errors.append(f"Slide {idx} (kpi_row) requires a non-empty 'metrics' array.")
        elif layout == "bar_chart":
            series = slide.get("series")
            if not isinstance(series, list) or len(series) == 0:
                errors.append(f"Slide {idx} (bar_chart) requires a non-empty 'series' array.")
    return errors


def _resolve_image_path(img_path: str, spec_dir: Path | None) -> str | None:
    if not img_path:
        return None
    p = Path(img_path)
    if p.is_absolute():
        return str(p) if p.exists() else None
    if spec_dir is not None:
        candidate = (spec_dir / p).resolve()
        if candidate.exists():
            return str(candidate)
    return str(p.resolve()) if p.exists() else None


def generate_bar_chart_image(
    series: list[dict[str, Any]],
    theme: dict[str, str],
    out_path: Path,
    unit: str = "",
) -> Path | None:
    """Render a clean 2x-DPI bar chart PNG using PIL (no matplotlib dependency)."""
    try:
        from PIL import Image, ImageDraw, ImageFont
    except ImportError:
        return None

    items = []
    for item in series[:8]:
        label = str(item.get("label", ""))[:18]
        try:
            val = float(item.get("value", 0))
        except (TypeError, ValueError):
            val = 0.0
        items.append((label, max(0.0, val)))
    if not items:
        return None

    w, h = 1400, 760
    img = Image.new("RGB", (w, h), color=hex_to_rgb(theme["surface"]))
    draw = ImageDraw.Draw(img)
    p_rgb = hex_to_rgb(theme["primary"])
    s_rgb = hex_to_rgb(theme["secondary"])
    a_rgb = hex_to_rgb(theme["accent"])
    text_rgb = hex_to_rgb(theme["text"])
    muted_rgb = hex_to_rgb(theme["muted"])
    border_rgb = hex_to_rgb(theme["border"])

    font_path_candidates = [
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\msyh.ttf",
        "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    ]
    font_file = next((fp for fp in font_path_candidates if os.path.exists(fp)), None)
    try:
        label_font = ImageFont.truetype(font_file, 24) if font_file else ImageFont.load_default()
        val_font = ImageFont.truetype(font_file, 22) if font_file else ImageFont.load_default()
    except Exception:
        label_font = ImageFont.load_default()
        val_font = ImageFont.load_default()

    pad_l, pad_r, pad_t, pad_b = 90, 60, 70, 120
    chart_w = w - pad_l - pad_r
    chart_h = h - pad_t - pad_b
    max_val = max((v for _, v in items), default=1.0) or 1.0

    for step in range(5):
        y = int(pad_t + chart_h * step / 4)
        draw.line([(pad_l, y), (w - pad_r, y)], fill=border_rgb, width=2)
        tick_val = max_val * (4 - step) / 4
        tick_text = f"{tick_val:.0f}{unit}" if tick_val >= 10 else f"{tick_val:.1f}{unit}"
        draw.text((12, y - 12), tick_text, fill=muted_rgb, font=val_font)

    n = len(items)
    slot_w = chart_w / n
    bar_w = min(110, int(slot_w * 0.56))
    palette = [p_rgb, s_rgb, a_rgb]
    for idx, (label, val) in enumerate(items):
        cx = int(pad_l + slot_w * (idx + 0.5))
        bh = int((val / max_val) * chart_h)
        x0 = cx - bar_w // 2
        x1 = cx + bar_w // 2
        y1 = pad_t + chart_h
        y0 = max(pad_t, y1 - bh)
        draw.rounded_rectangle([(x0, y0), (x1, y1)], radius=8, fill=palette[idx % len(palette)])
        v_text = f"{val:g}{unit}"
        draw.text((x0, max(16, y0 - 34)), v_text, fill=text_rgb, font=val_font)
        draw.text((max(pad_l, x0 - 10), y1 + 18), label, fill=text_rgb, font=label_font)

    img.save(out_path)
    return out_path


def generate_pil_assets(theme: dict[str, str], work_dir: Path) -> dict[str, Path]:
    """Generate path-agnostic gradient header bar and subtle slide background via PIL."""
    assets: dict[str, Path] = {}
    try:
        from PIL import Image, ImageDraw
    except ImportError:
        return assets

    p_rgb = hex_to_rgb(theme["primary"])
    s_rgb = hex_to_rgb(theme["secondary"])
    bg_rgb = hex_to_rgb(theme["bg"])

    # Horizontal gradient accent bar (1200 x 80)
    bar_w, bar_h = 1200, 80
    bar = Image.new("RGB", (bar_w, bar_h))
    draw = ImageDraw.Draw(bar)
    for x in range(bar_w):
        ratio = x / max(1, bar_w - 1)
        c = tuple(int(p_rgb[i] + (s_rgb[i] - p_rgb[i]) * ratio) for i in range(3))
        draw.line([(x, 0), (x, bar_h)], fill=c)
    bar_path = work_dir / "header_bar.png"
    bar.save(bar_path)
    assets["header_bar"] = bar_path

    # Subtle top-band slide background (1920 x 1080)
    bg_img = Image.new("RGB", (1920, 1080), color=bg_rgb)
    bg_draw = ImageDraw.Draw(bg_img)
    bg_draw.rectangle([(0, 0), (1920, 10)], fill=p_rgb)
    bg_path = work_dir / "slide_bg.png"
    bg_img.save(bg_path)
    assets["slide_bg"] = bg_path

    return assets


def detect_backend(requested: str) -> str:
    if requested in ("wps", "office", "pptx"):
        return requested
    if sys.platform == "win32":
        try:
            import winreg
            import win32com.client  # noqa: F401

            for progid, name in (("KWPP.Application", "wps"), ("PowerPoint.Application", "office")):
                try:
                    with winreg.OpenKey(winreg.HKEY_CLASSES_ROOT, progid):
                        return name
                except OSError:
                    continue
        except ImportError:
            pass
    try:
        import pptx  # noqa: F401

        return "pptx"
    except ImportError:
        return "unavailable"


def _com_set_font(font_obj: Any, font_name: str, size_pt: float, color_hex: str, bold: bool = False) -> None:
    """Safely configure WPS/Office COM font properties avoiding known WPS COM pitfalls."""
    font_obj.Name = font_name
    try:
        font_obj.NameFarEast = font_name
    except Exception:
        pass
    font_obj.Size = size_pt
    font_obj.Color.RGB = rgb_to_ole(hex_to_rgb(color_hex))
    # WPS COM pitfall guard: use MsoTriState (-1 / 0) instead of Python bool False
    font_obj.Bold = -1 if bold else 0


def _com_add_textbox(
    slide: Any,
    left: float,
    top: float,
    width: float,
    height: float,
    text: str,
    font_name: str,
    size_pt: float,
    color_hex: str,
    bold: bool = False,
    align: int = 1,
) -> Any:
    shape = slide.Shapes.AddTextbox(1, left, top, width, height)
    tf = shape.TextFrame
    # WPS COM pitfall guard: set WordWrap before text & alignment
    tf.WordWrap = -1
    tf.TextRange.Text = text
    tf.TextRange.ParagraphFormat.Alignment = align
    _com_set_font(tf.TextRange.Font, font_name, size_pt, color_hex, bold=bold)
    return shape


def _com_add_card(
    slide: Any,
    left: float,
    top: float,
    width: float,
    height: float,
    title: str,
    body: str,
    theme: dict[str, str],
) -> None:
    rect = slide.Shapes.AddShape(5, left, top, width, height)  # msoShapeRoundedRectangle
    rect.Fill.Solid()
    rect.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["surface"]))
    rect.Line.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["border"]))
    rect.Line.Weight = 1.0

    # Accent top bar on card
    accent = slide.Shapes.AddShape(1, left, top, width, 5)
    accent.Fill.Solid()
    accent.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["primary"]))
    accent.Line.Visible = 0

    _com_add_textbox(
        slide,
        left + 12,
        top + 14,
        width - 24,
        30,
        title,
        theme["font"],
        16,
        theme["primary"],
        bold=True,
    )
    body_font_size = 11 if len(body) > 80 else 13
    _com_add_textbox(
        slide,
        left + 12,
        top + 46,
        width - 24,
        max(30, height - 56),
        body,
        theme["font"],
        body_font_size,
        theme["text"],
        bold=False,
    )


def _fit_image_box(
    img_path: str,
    box_left: float,
    box_top: float,
    box_w: float,
    box_h: float,
) -> tuple[float, float, float, float]:
    """Compute aspect-ratio-preserving centered bounding box for an image."""
    try:
        from PIL import Image

        with Image.open(img_path) as im:
            iw, ih = im.size
        if iw > 0 and ih > 0:
            scale = min(box_w / iw, box_h / ih)
            w = iw * scale
            h = ih * scale
            return (box_left + (box_w - w) / 2.0, box_top + (box_h - h) / 2.0, w, h)
    except Exception:
        pass
    return (box_left, box_top, box_w, box_h)


def render_with_com(
    spec: dict[str, Any],
    output_path: Path,
    theme: dict[str, str],
    assets: dict[str, Path],
    backend: str,
    export_pdf: bool,
    spec_dir: Path | None = None,
    work_dir: Path | None = None,
) -> dict[str, Any]:
    import pythoncom
    import win32com.client

    pythoncom.CoInitialize()
    progid = "KWPP.Application" if backend == "wps" else "PowerPoint.Application"
    app = None
    pres = None
    pdf_path: Path | None = None
    cancel_requested = False

    def _handle_term_signal(signum: int, _frame: Any) -> None:
        nonlocal cancel_requested
        cancel_requested = True
        raise KeyboardInterrupt(f"Terminated by signal {signum}")

    prev_handlers: dict[int, Any] = {}
    for sig_name in ("SIGINT", "SIGTERM", "SIGBREAK"):
        sig_val = getattr(signal, sig_name, None)
        if sig_val is not None:
            try:
                prev_handlers[sig_val] = signal.getsignal(sig_val)
                signal.signal(sig_val, _handle_term_signal)
            except Exception:
                pass

    try:
        app = win32com.client.DispatchEx(progid)
        try:
            app.Visible = 1
        except Exception:
            pass
        pres = app.Presentations.Add(WithWindow=1)
        pres.PageSetup.SlideWidth = SLIDE_W_PT
        pres.PageSetup.SlideHeight = SLIDE_H_PT

        slides_data = spec.get("slides", [])
        for idx, sdata in enumerate(slides_data, start=1):
            if cancel_requested:
                raise KeyboardInterrupt("Render cancelled")
            slide = pres.Slides.Add(idx, 12)  # ppLayoutBlank
            if "slide_bg" in assets:
                bg_shape = slide.Shapes.AddPicture(
                    str(assets["slide_bg"].resolve()), 0, -1, 0, 0, SLIDE_W_PT, SLIDE_H_PT
                )
                bg_shape.ZOrder(1)  # msoSendToBack

            stype = sdata.get("type", "content")
            title = str(sdata.get("title", ""))
            subtitle = str(sdata.get("subtitle", ""))
            font = theme["font"]

            if stype == "cover":
                if "header_bar" in assets:
                    slide.Shapes.AddPicture(
                        str(assets["header_bar"].resolve()), 0, -1, 0, 170, SLIDE_W_PT, 8
                    )
                _com_add_textbox(slide, 70, 195, 820, 85, title, font, 38, theme["primary"], bold=True, align=2)
                if subtitle:
                    _com_add_textbox(slide, 90, 290, 780, 60, subtitle, font, 20, theme["muted"], bold=False, align=2)
                meta = str(sdata.get("meta", ""))
                if meta:
                    _com_add_textbox(slide, 90, 440, 780, 36, meta, font, 14, theme["muted"], bold=False, align=2)
                continue

            if stype == "section":
                bar = slide.Shapes.AddShape(1, 0, 190, SLIDE_W_PT, 160)
                bar.Fill.Solid()
                bar.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["primary"]))
                bar.Line.Visible = 0
                _com_add_textbox(slide, 70, 215, 820, 65, title, font, 34, "#FFFFFF", bold=True, align=2)
                if subtitle:
                    _com_add_textbox(slide, 90, 285, 780, 45, subtitle, font, 18, "#E2E8F0", bold=False, align=2)
                continue

            # Standard header for content slides
            if "header_bar" in assets:
                slide.Shapes.AddPicture(str(assets["header_bar"].resolve()), 0, -1, 40, 24, 10, 38)
            _com_add_textbox(slide, 60, 22, 840, 42, title, font, 24, theme["primary"], bold=True)
            if subtitle:
                _com_add_textbox(slide, 60, 64, 840, 28, subtitle, font, 13, theme["muted"])

            content_top = 104.0
            if stype == "content":
                bullets = sdata.get("bullets", [])
                body_text = "\n".join(f"- {item}" for item in bullets) if bullets else str(sdata.get("body", ""))
                _com_add_textbox(slide, 60, content_top, 840, 390, body_text, font, 18, theme["text"])

            elif stype == "two_column":
                left_col = sdata.get("left", {})
                right_col = sdata.get("right", {})
                _com_add_card(
                    slide,
                    48,
                    content_top,
                    420,
                    380,
                    str(left_col.get("title", "Left")),
                    "\n".join(f"- {b}" for b in left_col.get("bullets", [])) or str(left_col.get("body", "")),
                    theme,
                )
                _com_add_card(
                    slide,
                    492,
                    content_top,
                    420,
                    380,
                    str(right_col.get("title", "Right")),
                    "\n".join(f"- {b}" for b in right_col.get("bullets", [])) or str(right_col.get("body", "")),
                    theme,
                )

            elif stype in ("cards_2x3", "cards_1x4_info"):
                cards = sdata.get("cards", [])
                cols = 3 if stype == "cards_2x3" else 4
                rows = 2 if stype == "cards_2x3" else 1
                gap = 18.0
                margin_x = 48.0
                card_w = (SLIDE_W_PT - margin_x * 2 - gap * (cols - 1)) / cols
                card_h = (390.0 - gap * (rows - 1)) / rows
                for cidx, card in enumerate(cards[: cols * rows]):
                    r = cidx // cols
                    c = cidx % cols
                    _com_add_card(
                        slide,
                        margin_x + c * (card_w + gap),
                        content_top + r * (card_h + gap),
                        card_w,
                        card_h,
                        str(card.get("title", "")),
                        str(card.get("body", "")),
                        theme,
                    )

            elif stype == "table":
                columns = sdata.get("columns", [])
                rows_data = sdata.get("rows", [])
                if columns:
                    n_rows = len(rows_data) + 1
                    n_cols = len(columns)
                    tbl_shape = slide.Shapes.AddTable(n_rows, n_cols, 48, content_top, 864, min(380, 42 * n_rows))
                    tbl = tbl_shape.Table
                    for c_idx, col_name in enumerate(columns, start=1):
                        cell = tbl.Cell(1, c_idx)
                        cell.Shape.Fill.Solid()
                        cell.Shape.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["primary"]))
                        cell.Shape.TextFrame.TextRange.Text = str(col_name)
                        _com_set_font(cell.Shape.TextFrame.TextRange.Font, font, 14, "#FFFFFF", bold=True)
                    for r_idx, row in enumerate(rows_data, start=2):
                        zebra = theme["bg"] if r_idx % 2 == 0 else theme["surface"]
                        for c_idx in range(1, n_cols + 1):
                            val = str(row[c_idx - 1]) if c_idx - 1 < len(row) else ""
                            cell = tbl.Cell(r_idx, c_idx)
                            cell.Shape.Fill.Solid()
                            cell.Shape.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(zebra))
                            cell.Shape.TextFrame.TextRange.Text = val
                            _com_set_font(cell.Shape.TextFrame.TextRange.Font, font, 13, theme["text"], bold=False)

            elif stype == "timeline_horiz":
                steps = sdata.get("steps", [])
                count = max(1, min(len(steps), 5))
                gap = 16.0
                card_w = (864.0 - gap * (count - 1)) / count
                line = slide.Shapes.AddShape(1, 48, content_top + 28, 864, 4)
                line.Fill.Solid()
                line.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["accent"]))
                line.Line.Visible = 0
                for s_idx, step in enumerate(steps[:count]):
                    x = 48.0 + s_idx * (card_w + gap)
                    _com_add_card(
                        slide,
                        x,
                        content_top + 48,
                        card_w,
                        310,
                        str(step.get("label", f"Step {s_idx + 1}")),
                        str(step.get("detail", "")),
                        theme,
                    )

            elif stype == "tagline_bar":
                tagline = str(sdata.get("tagline", ""))
                bar = slide.Shapes.AddShape(5, 60, 180, 840, 120)
                bar.Fill.Solid()
                bar.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["primary"]))
                bar.Line.Visible = 0
                _com_add_textbox(slide, 80, 210, 800, 64, tagline, font, 26, "#FFFFFF", bold=True, align=2)
                notes = str(sdata.get("body", ""))
                if notes:
                    _com_add_textbox(slide, 80, 330, 800, 140, notes, font, 16, theme["text"], align=2)

            elif stype == "kpi_row":
                metrics = sdata.get("metrics", [])
                count = max(1, min(len(metrics), 4))
                gap = 20.0
                card_w = (864.0 - gap * (count - 1)) / count
                for m_idx, metric in enumerate(metrics[:count]):
                    x = 48.0 + m_idx * (card_w + gap)
                    rect = slide.Shapes.AddShape(5, x, content_top + 20, card_w, 260)
                    rect.Fill.Solid()
                    rect.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["surface"]))
                    rect.Line.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["border"]))
                    rect.Line.Weight = 1.0
                    accent = slide.Shapes.AddShape(1, x, content_top + 20, card_w, 6)
                    accent.Fill.Solid()
                    accent.Fill.ForeColor.RGB = rgb_to_ole(hex_to_rgb(theme["primary"]))
                    accent.Line.Visible = 0
                    _com_add_textbox(
                        slide, x + 12, content_top + 48, card_w - 24, 34,
                        str(metric.get("label", "")), font, 14, theme["muted"], bold=True, align=2,
                    )
                    _com_add_textbox(
                        slide, x + 12, content_top + 100, card_w - 24, 70,
                        str(metric.get("value", "")), font, 34, theme["primary"], bold=True, align=2,
                    )
                    delta = str(metric.get("delta", ""))
                    if delta:
                        _com_add_textbox(
                            slide, x + 12, content_top + 185, card_w - 24, 60,
                            delta, font, 13, theme["accent"], bold=False, align=2,
                        )
                footnote = str(sdata.get("body", ""))
                if footnote:
                    _com_add_textbox(slide, 48, content_top + 310, 864, 70, footnote, font, 14, theme["muted"])

            elif stype == "bar_chart":
                series = sdata.get("series", [])
                unit = str(sdata.get("unit", ""))
                summary_bullets = sdata.get("bullets", [])
                chart_file = (work_dir or output_path.parent) / f"chart_{idx}.png"
                generated = generate_bar_chart_image(series, theme, chart_file, unit=unit)
                if generated and generated.exists():
                    chart_w = 560.0 if summary_bullets else 820.0
                    il, it, iw, ih = _fit_image_box(str(generated), 48.0, content_top, chart_w, 360.0)
                    slide.Shapes.AddPicture(str(generated.resolve()), 0, -1, il, it, iw, ih)
                if summary_bullets:
                    _com_add_card(
                        slide, 632.0, content_top, 280.0, 360.0,
                        str(sdata.get("summaryTitle", "Key Insights")),
                        "\n".join(f"- {b}" for b in summary_bullets),
                        theme,
                    )

            elif stype == "image":
                img_path = _resolve_image_path(str(sdata.get("imagePath", "")), spec_dir)
                caption = str(sdata.get("caption", ""))
                if img_path:
                    il, it, iw, ih = _fit_image_box(img_path, 80.0, content_top, 800.0, 340.0)
                    slide.Shapes.AddPicture(str(Path(img_path).resolve()), 0, -1, il, it, iw, ih)
                if caption:
                    _com_add_textbox(slide, 80, 456, 800, 36, caption, font, 14, theme["muted"], align=2)

            notes_text = str(sdata.get("notes", "")).strip()
            if notes_text:
                try:
                    slide.NotesPage.Shapes.Placeholders(2).TextFrame.TextRange.Text = notes_text
                except Exception:
                    pass

            # Footer page number
            _com_add_textbox(slide, 860, 505, 60, 24, f"{idx}/{len(slides_data)}", font, 11, theme["muted"], align=3)

        # WPS COM pitfall guard: SaveAs requires absolute normalized path
        output_path.parent.mkdir(parents=True, exist_ok=True)
        abs_pptx = str(output_path.resolve())
        pres.SaveAs(abs_pptx)

        if export_pdf:
            pdf_path = output_path.with_suffix(".pdf")
            try:
                pres.SaveAs(str(pdf_path.resolve()), 32)  # ppSaveAsPDF = 32
            except Exception:
                try:
                    pres.ExportAsFixedFormat(str(pdf_path.resolve()), 2)  # ppFixedFormatTypePDF = 2
                except Exception:
                    pdf_path = None
    finally:
        if pres is not None:
            try:
                pres.Close()
            except Exception:
                pass
        if app is not None:
            try:
                app.Quit()
            except Exception:
                pass
        for sig_val, prev_handler in prev_handlers.items():
            try:
                signal.signal(sig_val, prev_handler)
            except Exception:
                pass
        pythoncom.CoUninitialize()

    return {
        "pptxPath": str(output_path.resolve()),
        "pdfPath": str(pdf_path.resolve()) if pdf_path and pdf_path.exists() else None,
        "engineUsed": f"{backend}-com",
        "slideCount": len(spec.get("slides", [])),
    }


def render_with_pptx(
    spec: dict[str, Any],
    output_path: Path,
    theme: dict[str, str],
    assets: dict[str, Path],
    spec_dir: Path | None = None,
    work_dir: Path | None = None,
) -> dict[str, Any]:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.util import Inches, Pt

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]

    p_rgb = RGBColor(*hex_to_rgb(theme["primary"]))
    t_rgb = RGBColor(*hex_to_rgb(theme["text"]))
    m_rgb = RGBColor(*hex_to_rgb(theme["muted"]))
    surf_rgb = RGBColor(*hex_to_rgb(theme["surface"]))
    border_rgb = RGBColor(*hex_to_rgb(theme["border"]))

    slides_data = spec.get("slides", [])
    for idx, sdata in enumerate(slides_data, start=1):
        slide = prs.slides.add_slide(blank)
        if "slide_bg" in assets:
            slide.shapes.add_picture(str(assets["slide_bg"]), Inches(0), Inches(0), prs.slide_width, prs.slide_height)

        title = str(sdata.get("title", ""))
        subtitle = str(sdata.get("subtitle", ""))
        stype = sdata.get("type", "content")

        tb = slide.shapes.add_textbox(Inches(0.8), Inches(0.4 if stype != "cover" else 2.5), Inches(11.7), Inches(1.0))
        tf = tb.text_frame
        tf.word_wrap = True
        p = tf.paragraphs[0]
        p.text = title
        p.font.name = theme["font"]
        p.font.size = Pt(36 if stype == "cover" else 24)
        p.font.bold = True
        p.font.color.rgb = p_rgb

        if subtitle:
            sb = slide.shapes.add_textbox(Inches(0.8), Inches(1.1 if stype != "cover" else 3.6), Inches(11.7), Inches(0.6))
            sp = sb.text_frame.paragraphs[0]
            sp.text = subtitle
            sp.font.name = theme["font"]
            sp.font.size = Pt(18 if stype == "cover" else 13)
            sp.font.color.rgb = m_rgb

        if stype == "content":
            bullets = sdata.get("bullets", [])
            body_text = "\n".join(f"- {b}" for b in bullets) if bullets else str(sdata.get("body", ""))
            bb = slide.shapes.add_textbox(Inches(0.8), Inches(1.6), Inches(11.7), Inches(5.0))
            bb.text_frame.word_wrap = True
            bp = bb.text_frame.paragraphs[0]
            bp.text = body_text
            bp.font.name = theme["font"]
            bp.font.size = Pt(18)
            bp.font.color.rgb = t_rgb

        elif stype == "section":
            pass

        elif stype == "two_column":
            left_col = sdata.get("left", {})
            right_col = sdata.get("right", {})
            for col_x, col_data in ((0.7, left_col), (6.8, right_col)):
                col_title = str(col_data.get("title", ""))
                col_body = "\n".join(f"- {b}" for b in col_data.get("bullets", [])) or str(col_data.get("body", ""))
                cb = slide.shapes.add_textbox(Inches(col_x), Inches(1.6), Inches(5.8), Inches(5.0))
                cb.text_frame.word_wrap = True
                cp = cb.text_frame.paragraphs[0]
                cp.text = f"{col_title}\n{col_body}".strip()
                cp.font.name = theme["font"]
                cp.font.size = Pt(16)
                cp.font.color.rgb = t_rgb

        elif stype in ("cards_2x3", "cards_1x4_info"):
            cards = sdata.get("cards", [])
            cols = 3 if stype == "cards_2x3" else 4
            rows = 2 if stype == "cards_2x3" else 1
            gap_in = 0.25
            margin_in = 0.65
            card_w = (13.333 - margin_in * 2 - gap_in * (cols - 1)) / cols
            card_h = (5.2 - gap_in * (rows - 1)) / rows
            for cidx, card in enumerate(cards[: cols * rows]):
                r = cidx // cols
                c = cidx % cols
                cx = margin_in + c * (card_w + gap_in)
                cy = 1.6 + r * (card_h + gap_in)
                box = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(cx), Inches(cy), Inches(card_w), Inches(card_h))
                box.fill.solid()
                box.fill.fore_color.rgb = surf_rgb
                box.line.color.rgb = border_rgb
                tf_c = box.text_frame
                tf_c.word_wrap = True
                p0 = tf_c.paragraphs[0]
                p0.text = str(card.get("title", ""))
                p0.font.name = theme["font"]
                p0.font.size = Pt(15)
                p0.font.bold = True
                p0.font.color.rgb = p_rgb
                p1 = tf_c.add_paragraph()
                p1.text = str(card.get("body", ""))
                p1.font.name = theme["font"]
                p1.font.size = Pt(12)
                p1.font.color.rgb = t_rgb

        elif stype == "kpi_row":
            metrics = sdata.get("metrics", [])
            count = max(1, min(len(metrics), 4))
            gap_in = 0.25
            card_w = (12.0 - gap_in * (count - 1)) / count
            for m_idx, metric in enumerate(metrics[:count]):
                cx = 0.65 + m_idx * (card_w + gap_in)
                box = slide.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(cx), Inches(1.8), Inches(card_w), Inches(3.5))
                box.fill.solid()
                box.fill.fore_color.rgb = surf_rgb
                box.line.color.rgb = border_rgb
                tf_m = box.text_frame
                tf_m.word_wrap = True
                p0 = tf_m.paragraphs[0]
                p0.text = str(metric.get("label", ""))
                p0.font.name = theme["font"]
                p0.font.size = Pt(14)
                p0.font.color.rgb = m_rgb
                p1 = tf_m.add_paragraph()
                p1.text = str(metric.get("value", ""))
                p1.font.name = theme["font"]
                p1.font.size = Pt(32)
                p1.font.bold = True
                p1.font.color.rgb = p_rgb
                delta = str(metric.get("delta", ""))
                if delta:
                    p2 = tf_m.add_paragraph()
                    p2.text = delta
                    p2.font.name = theme["font"]
                    p2.font.size = Pt(12)
                    p2.font.color.rgb = t_rgb

        elif stype == "bar_chart":
            series = sdata.get("series", [])
            unit = str(sdata.get("unit", ""))
            chart_file = (work_dir or output_path.parent) / f"chart_{idx}.png"
            generated = generate_bar_chart_image(series, theme, chart_file, unit=unit)
            if generated and generated.exists():
                slide.shapes.add_picture(str(generated.resolve()), Inches(0.8), Inches(1.6), width=Inches(11.5))

        elif stype == "timeline_horiz":
            steps = sdata.get("steps", [])
            text_lines = [f"{i}. {s.get('label', '')}: {s.get('detail', '')}" for i, s in enumerate(steps, start=1)]
            bb = slide.shapes.add_textbox(Inches(0.8), Inches(1.6), Inches(11.7), Inches(5.0))
            bb.text_frame.word_wrap = True
            bp = bb.text_frame.paragraphs[0]
            bp.text = "\n".join(text_lines)
            bp.font.name = theme["font"]
            bp.font.size = Pt(16)
            bp.font.color.rgb = t_rgb

        elif stype == "tagline_bar":
            tagline = str(sdata.get("tagline", ""))
            body = str(sdata.get("body", ""))
            bb = slide.shapes.add_textbox(Inches(0.8), Inches(2.2), Inches(11.7), Inches(3.5))
            bb.text_frame.word_wrap = True
            bp = bb.text_frame.paragraphs[0]
            bp.text = f"{tagline}\n\n{body}".strip()
            bp.font.name = theme["font"]
            bp.font.size = Pt(22)
            bp.font.color.rgb = p_rgb

        elif stype == "image":
            img_path = _resolve_image_path(str(sdata.get("imagePath", "")), spec_dir)
            caption = str(sdata.get("caption", ""))
            if img_path:
                slide.shapes.add_picture(str(Path(img_path).resolve()), Inches(1.1), Inches(1.6), width=Inches(11.1))
            if caption:
                cb = slide.shapes.add_textbox(Inches(1.1), Inches(6.4), Inches(11.1), Inches(0.5))
                cp = cb.text_frame.paragraphs[0]
                cp.text = caption
                cp.font.name = theme["font"]
                cp.font.size = Pt(14)
                cp.font.color.rgb = m_rgb

        elif stype == "table":
            columns = sdata.get("columns", [])
            rows_data = sdata.get("rows", [])
            if columns:
                tbl = slide.shapes.add_table(
                    len(rows_data) + 1, len(columns), Inches(0.7), Inches(1.6), Inches(11.9), Inches(4.5)
                ).table
                for c_idx, col_name in enumerate(columns):
                    tbl.cell(0, c_idx).text = str(col_name)
                for r_idx, row in enumerate(rows_data, start=1):
                    for c_idx in range(len(columns)):
                        tbl.cell(r_idx, c_idx).text = str(row[c_idx]) if c_idx < len(row) else ""

        notes_text = str(sdata.get("notes", "")).strip()
        if notes_text:
            try:
                slide.notes_slide.notes_text_frame.text = notes_text
            except Exception:
                pass

    output_path.parent.mkdir(parents=True, exist_ok=True)
    prs.save(str(output_path.resolve()))
    return {
        "pptxPath": str(output_path.resolve()),
        "pdfPath": None,
        "engineUsed": "python-pptx",
        "slideCount": len(slides_data),
    }


def check_pdf_overflow(pdf_path: str | None) -> list[str]:
    if not pdf_path or not os.path.exists(pdf_path):
        return []
    warnings: list[str] = []
    try:
        import fitz  # PyMuPDF

        doc = fitz.open(pdf_path)
        for idx, page in enumerate(doc, start=1):
            rect = page.rect
            for block in page.get_text("blocks"):
                x0, y0, x1, y1 = block[:4]
                if x1 > rect.width - 8 or y1 > rect.height - 8:
                    warnings.append(f"Slide {idx}: text block approaches slide edge ({x1:.0f}, {y1:.0f})")
        doc.close()
    except ImportError:
        pass
    except Exception as exc:
        warnings.append(f"PDF overflow check skipped: {exc}")
    return warnings


def main() -> int:
    parser = argparse.ArgumentParser(description="DSH path-agnostic JSON-driven PPT engine")
    parser.add_argument("--spec", required=True, help="Path to slides.json")
    parser.add_argument("--output", required=True, help="Target .pptx output path")
    parser.add_argument("--backend", default="auto", choices=["auto", "wps", "office", "pptx"])
    parser.add_argument("--no-pdf", action="store_true", help="Skip sibling PDF export on COM backend")
    parser.add_argument("--dry-run", action="store_true", help="Validate slides.json without rendering")
    args = parser.parse_args()

    spec_path = Path(args.spec)
    if not spec_path.exists():
        print(json.dumps({"ok": False, "error": f"Spec file not found: {spec_path}"}))
        return 1

    try:
        spec = json.loads(spec_path.read_text(encoding="utf-8"))
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"Invalid JSON in {spec_path}: {exc}"}))
        return 1

    errors = validate_spec(spec)
    if errors:
        print(json.dumps({"ok": False, "validationErrors": errors}))
        return 1

    theme = resolve_theme(spec)
    backend = detect_backend(args.backend)

    if args.dry_run:
        print(
            json.dumps(
                {
                    "ok": True,
                    "dryRun": True,
                    "detectedBackend": backend,
                    "slideCount": len(spec.get("slides", [])),
                    "theme": spec.get("theme", "academic_blue"),
                }
            )
        )
        return 0

    if backend == "unavailable":
        print(
            json.dumps(
                {
                    "ok": False,
                    "error": "No PPT rendering backend available (install WPS/MS Office + pywin32, or python-pptx).",
                }
            )
        )
        return 1

    output_path = Path(args.output)
    try:
        with tempfile.TemporaryDirectory(prefix="dsh-pptengine-") as tmp_dir:
            tmp_path = Path(tmp_dir)
            assets = generate_pil_assets(theme, tmp_path)
            if backend in ("wps", "office"):
                result = render_with_com(
                    spec=spec,
                    output_path=output_path,
                    theme=theme,
                    assets=assets,
                    backend=backend,
                    export_pdf=not args.no_pdf,
                    spec_dir=spec_path.parent,
                    work_dir=tmp_path,
                )
            else:
                result = render_with_pptx(
                    spec=spec,
                    output_path=output_path,
                    theme=theme,
                    assets=assets,
                    spec_dir=spec_path.parent,
                    work_dir=tmp_path,
                )
    except KeyboardInterrupt as exc:
        print(json.dumps({"ok": False, "backend": backend, "cancelled": True, "error": str(exc) or "Cancelled"}, ensure_ascii=False))
        return 130
    except Exception as exc:
        print(json.dumps({"ok": False, "backend": backend, "error": str(exc)}, ensure_ascii=False))
        return 1

    overflow_warnings = check_pdf_overflow(result.get("pdfPath"))
    result["ok"] = True
    result["overflowWarnings"] = overflow_warnings
    print(json.dumps(result, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
