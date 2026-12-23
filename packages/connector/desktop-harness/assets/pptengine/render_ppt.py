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
    return errors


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
) -> dict[str, Any]:
    import pythoncom
    import win32com.client

    pythoncom.CoInitialize()
    progid = "KWPP.Application" if backend == "wps" else "PowerPoint.Application"
    app = None
    pres = None
    pdf_path: Path | None = None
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

            elif stype == "image":
                img_path = str(sdata.get("imagePath", ""))
                caption = str(sdata.get("caption", ""))
                if img_path and os.path.exists(img_path):
                    il, it, iw, ih = _fit_image_box(img_path, 80.0, content_top, 800.0, 340.0)
                    slide.Shapes.AddPicture(str(Path(img_path).resolve()), 0, -1, il, it, iw, ih)
                if caption:
                    _com_add_textbox(slide, 80, 456, 800, 36, caption, font, 14, theme["muted"], align=2)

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
) -> dict[str, Any]:
    from pptx import Presentation
    from pptx.dml.color import RGBColor
    from pptx.util import Inches, Pt

    prs = Presentation()
    prs.slide_width = Inches(13.333)
    prs.slide_height = Inches(7.5)
    blank = prs.slide_layouts[6]

    p_rgb = RGBColor(*hex_to_rgb(theme["primary"]))
    t_rgb = RGBColor(*hex_to_rgb(theme["text"]))
    m_rgb = RGBColor(*hex_to_rgb(theme["muted"]))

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
            text_lines = [f"- {c.get('title', '')}: {c.get('body', '')}" for c in cards]
            bb = slide.shapes.add_textbox(Inches(0.8), Inches(1.6), Inches(11.7), Inches(5.0))
            bb.text_frame.word_wrap = True
            bp = bb.text_frame.paragraphs[0]
            bp.text = "\n".join(text_lines)
            bp.font.name = theme["font"]
            bp.font.size = Pt(16)
            bp.font.color.rgb = t_rgb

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
            img_path = str(sdata.get("imagePath", ""))
            caption = str(sdata.get("caption", ""))
            if img_path and os.path.exists(img_path):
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
            assets = generate_pil_assets(theme, Path(tmp_dir))
            if backend in ("wps", "office"):
                result = render_with_com(
                    spec=spec,
                    output_path=output_path,
                    theme=theme,
                    assets=assets,
                    backend=backend,
                    export_pdf=not args.no_pdf,
                )
            else:
                result = render_with_pptx(spec=spec, output_path=output_path, theme=theme, assets=assets)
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
