---
name: harness-zotero
description: Operate Zotero literature library and 7-category academic research pipelines via cli-anything-zotero.
---

# Zotero Academic Research Harness

Use `cli-anything-zotero` for structured literature management and academic workflows.

## Core Commands
- List available academic skills: `cli-anything-zotero skills list`
- Search local library catalog: `cli-anything-zotero catalog search "<query>" --json`
- Run full recommended pipelines:
  - Original article: `cli-anything-zotero skills pipeline original_article`
  - Meta-analysis: `cli-anything-zotero skills pipeline meta_analysis`
  - Thesis workflow: `cli-anything-zotero skills pipeline thesis`
- Check journal figure/formatting rules: `cli-anything-zotero skills journal "Nature"`

## 7 Academic Skill Categories
- `search`: fast search, systematic review, deep literature search
- `research`: ideation, brainstorming, hypothesis generation, deep research
- `writing`: manuscript drafting, IMRAD sections, citations, outlining, revision
- `review`: 5-reviewer simulation, peer review, adversarial critique, citation verification
- `visualization`: slides, schematic diagrams, posters, journal-grade figures
- `analysis`: exploratory analysis, statistics, evidence grading
- `pipeline`: end-to-end research-to-manuscript orchestration
