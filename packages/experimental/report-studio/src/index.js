/**
 * @deepseek-ai/dsh-report-studio
 * Interactive HTML decision report and BI table engine powered by @tanstack/react-table.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path'
import { defineTool } from '@deepseek-ai/dsh-tools'
import {
  createTable,
  getCoreRowModel,
  getFilteredRowModel,
  getSortedRowModel,
} from '@tanstack/react-table'

export const name = 'report-studio'
export const inject = ['tools']

function textResult(data) {
  return [{ type: 'text', text: typeof data === 'string' ? data : JSON.stringify(data, null, 2) }]
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Use @tanstack/react-table's core engine to sort/filter tabular rows headlessly.
 */
export function processTableData({ columns, rows, sortBy = [], globalFilter = '' }) {
  const colDefs = columns.map((col) =>
    typeof col === 'string'
      ? { id: col, accessorKey: col, header: col }
      : { id: col.key || col.id, accessorKey: col.key || col.id, header: col.label || col.header || col.key },
  )

  const table = createTable({
    data: Array.isArray(rows) ? rows : [],
    columns: colDefs,
    state: {
      sorting: sortBy,
      globalFilter,
    },
    onStateChange: () => {},
    renderFallbackValue: '',
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  })

  const processedRows = table.getRowModel().rows.map((r) => r.original)
  return {
    columns: colDefs.map((c) => ({ key: c.id, label: String(c.header) })),
    totalRows: Array.isArray(rows) ? rows.length : 0,
    filteredRows: processedRows.length,
    rows: processedRows,
  }
}

export function renderInteractiveReportHtml({ title, subtitle = '', kpis = [], columns = [], rows = [] }) {
  const normalizedCols = columns.map((c) =>
    typeof c === 'string' ? { key: c, label: c } : { key: c.key || c.id, label: c.label || c.header || c.key },
  )
  const kpiCards = (Array.isArray(kpis) ? kpis : [])
    .map(
      (k) => `
      <div class="kpi-card">
        <div class="kpi-label">${escapeHtml(k.label)}</div>
        <div class="kpi-value">${escapeHtml(k.value)}</div>
        ${k.delta ? `<div class="kpi-delta">${escapeHtml(k.delta)}</div>` : ''}
      </div>`,
    )
    .join('\n')

  const dataJson = JSON.stringify({ columns: normalizedCols, rows })
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029')

  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { --bg: #f8fafc; --surface: #ffffff; --border: #e2e8f0; --text: #0f172a; --muted: #64748b; --accent: #2563eb; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; background: var(--bg); color: var(--text); padding: 28px; }
    .container { max-width: 1180px; margin: 0 auto; }
    header { margin-bottom: 24px; }
    h1 { margin: 0 0 6px; font-size: 26px; font-weight: 700; }
    .subtitle { color: var(--muted); font-size: 14px; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 14px; margin-bottom: 24px; }
    .kpi-card { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 14px 16px; }
    .kpi-label { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
    .kpi-value { font-size: 22px; font-weight: 700; }
    .kpi-delta { font-size: 12px; color: var(--accent); margin-top: 4px; }
    .toolbar { display: flex; gap: 10px; align-items: center; justify-content: space-between; margin-bottom: 12px; flex-wrap: wrap; }
    .search { padding: 8px 12px; border: 1px solid var(--border); border-radius: 8px; min-width: 260px; font-size: 14px; }
    .btn { padding: 8px 14px; border: 1px solid var(--border); background: var(--surface); border-radius: 8px; cursor: pointer; font-size: 13px; font-weight: 600; }
    .btn:hover { border-color: var(--accent); color: var(--accent); }
    .table-wrap { background: var(--surface); border: 1px solid var(--border); border-radius: 10px; overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 10px 14px; border-bottom: 1px solid var(--border); }
    th { background: #f1f5f9; font-weight: 600; cursor: pointer; user-select: none; white-space: nowrap; }
    tr:hover td { background: #f8fafc; }
    .meta { font-size: 12px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">
    <header>
      <h1>${escapeHtml(title)}</h1>
      ${subtitle ? `<div class="subtitle">${escapeHtml(subtitle)}</div>` : ''}
    </header>
    ${kpiCards ? `<section class="kpi-grid">${kpiCards}</section>` : ''}
    <div class="toolbar">
      <input id="filterInput" class="search" type="search" placeholder="筛选任意列..." />
      <div style="display:flex;gap:10px;align-items:center;">
        <span id="rowMeta" class="meta"></span>
        <button id="exportCsv" class="btn" type="button">导出 CSV</button>
      </div>
    </div>
    <div class="table-wrap">
      <table>
        <thead><tr id="headRow"></tr></thead>
        <tbody id="bodyRows"></tbody>
      </table>
    </div>
  </div>
  <script>
    const DATA = ${dataJson};
    let sortKey = null;
    let sortAsc = true;
    let query = '';
    function render() {
      const q = query.trim().toLowerCase();
      let rows = DATA.rows.filter(r => !q || DATA.columns.some(c => String(r[c.key] ?? '').toLowerCase().includes(q)));
      if (sortKey) {
        rows = [...rows].sort((a, b) => {
          const av = a[sortKey] ?? '';
          const bv = b[sortKey] ?? '';
          const numA = Number(av), numB = Number(bv);
          const cmp = (!Number.isNaN(numA) && !Number.isNaN(numB) && av !== '' && bv !== '')
            ? numA - numB
            : String(av).localeCompare(String(bv), 'zh-CN');
          return sortAsc ? cmp : -cmp;
        });
      }
      document.getElementById('rowMeta').textContent = '显示 ' + rows.length + ' / ' + DATA.rows.length + ' 条';
      const head = document.getElementById('headRow');
      head.innerHTML = '';
      for (const col of DATA.columns) {
        const th = document.createElement('th');
        const arrow = sortKey === col.key ? (sortAsc ? ' [ASC]' : ' [DESC]') : '';
        th.textContent = col.label + arrow;
        th.onclick = () => {
          if (sortKey === col.key) sortAsc = !sortAsc;
          else { sortKey = col.key; sortAsc = true; }
          render();
        };
        head.appendChild(th);
      }
      const body = document.getElementById('bodyRows');
      body.innerHTML = '';
      for (const r of rows) {
        const tr = document.createElement('tr');
        for (const col of DATA.columns) {
          const td = document.createElement('td');
          td.textContent = String(r[col.key] ?? '');
          tr.appendChild(td);
        }
        body.appendChild(tr);
      }
    }
    document.getElementById('filterInput').addEventListener('input', e => { query = e.target.value; render(); });
    document.getElementById('exportCsv').addEventListener('click', () => {
      const esc = v => {
        const s = String(v ?? '');
        const safe = /^[=+\\-@\\t\\r]/.test(s) ? "'" + s : s;
        return '"' + safe.replace(/"/g, '""') + '"';
      };
      const lines = [DATA.columns.map(c => esc(c.label)).join(',')];
      for (const r of DATA.rows) lines.push(DATA.columns.map(c => esc(r[c.key])).join(','));
      const blob = new Blob([lines.join('\\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'report.csv';
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    });
    render();
  </script>
</body>
</html>`
}

export async function resolveWorkspaceCwd(ctx, exec, explicitCwd) {
  if (typeof explicitCwd === 'string' && explicitCwd.trim()) return resolve(explicitCwd.trim())
  const wd = ctx?.get?.('workingDirectory') ?? ctx?.workingDirectory
  if (wd && exec?.agent && typeof wd.ensure === 'function') {
    let dir
    try {
      dir = await wd.ensure(exec.agent, exec.signal)
    } catch (_wdErr) {
      // Fallback to process.cwd() when session workingDirectory is unavailable.
    }
    if (dir) return resolve(dir)
  }
  return process.cwd()
}

export function resolveSafeHtmlOutputPath(outputPath, workspaceRoot) {
  const raw = String(outputPath || '').trim()
  if (!raw) throw new Error('output_path must be a non-empty file path')
  const ext = extname(raw).toLowerCase()
  if (ext !== '.html' && ext !== '.htm') {
    throw new Error(`output_path must end with .html or .htm (received "${raw}")`)
  }
  const root = resolve(workspaceRoot)
  const target = isAbsolute(raw) ? resolve(raw) : resolve(join(root, raw))
  const rel = relative(root, target)
  if (!isAbsolute(raw) && (rel.startsWith('..') || isAbsolute(rel))) {
    throw new Error(`Relative output_path "${raw}" escapes workspace root "${root}"`)
  }
  return target
}

export function apply(ctx) {
  const tools = [
    defineTool({
      name: 'report_analyze_table',
      host: 'independent',
      description: 'Sort and filter structured table datasets using @tanstack/react-table core engine.',
      parameters: {
        columns_json: { type: 'string', required: true, description: 'JSON array of column names or {key, label} objects' },
        rows_json: { type: 'string', required: true, description: 'JSON array of row objects' },
        sort_by: { type: 'string', description: 'Optional column key to sort by' },
        sort_desc: { type: 'boolean', description: 'Sort descending if true' },
        filter: { type: 'string', description: 'Optional global filter text' },
      },
      async execute(args) {
        const columns = JSON.parse(args.columns_json)
        const rows = JSON.parse(args.rows_json)
        if (!Array.isArray(columns) || !Array.isArray(rows)) {
          throw new Error('columns_json and rows_json must both parse to JSON arrays')
        }
        const sortBy = args.sort_by ? [{ id: args.sort_by, desc: Boolean(args.sort_desc) }] : []
        return processTableData({ columns, rows, sortBy, globalFilter: args.filter || '' })
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
    defineTool({
      name: 'report_generate_html',
      host: 'independent',
      description: 'Generate a self-contained interactive HTML BI report with KPI cards, sortable/filterable table, and CSV export.',
      parameters: {
        title: { type: 'string', required: true, description: 'Report title' },
        subtitle: { type: 'string', description: 'Optional subtitle or generation timestamp' },
        kpis_json: { type: 'string', description: 'Optional JSON array of {label, value, delta} KPI cards' },
        columns_json: { type: 'string', required: true, description: 'JSON array of column names or {key, label} objects' },
        rows_json: { type: 'string', required: true, description: 'JSON array of row objects' },
        output_path: { type: 'string', required: true, description: 'Output .html file path (relative to session workspace or absolute)' },
      },
      async execute(args, exec) {
        const columns = JSON.parse(args.columns_json)
        const rows = JSON.parse(args.rows_json)
        const kpis = args.kpis_json ? JSON.parse(args.kpis_json) : []
        if (!Array.isArray(columns) || !Array.isArray(rows) || !Array.isArray(kpis)) {
          throw new Error('columns_json, rows_json, and kpis_json must parse to JSON arrays')
        }
        const cwd = await resolveWorkspaceCwd(ctx, exec)
        const target = resolveSafeHtmlOutputPath(args.output_path, cwd)
        const html = renderInteractiveReportHtml({
          title: args.title,
          subtitle: args.subtitle || '',
          kpis,
          columns,
          rows,
        })
        mkdirSync(dirname(target), { recursive: true })
        writeFileSync(target, html, 'utf8')
        return { ok: true, outputPath: target, bytes: Buffer.byteLength(html, 'utf8'), rowCount: rows.length }
      },
      output: { schema: { type: 'object', additionalProperties: true }, render: (_a, v) => textResult(v) },
    }),
  ]

  for (const tool of tools) {
    ctx.effect?.(() => ctx.tools.register(tool), `report-studio: ${tool.name}`)
  }
}
