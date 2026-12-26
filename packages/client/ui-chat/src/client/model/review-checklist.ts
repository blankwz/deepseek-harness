/**
 * Lody-inspired derived Code Review Checklist state and collapsed file tree.
 *
 * Reviewed snippet (diff block) ids are the single source of truth; file and
 * directory check states (`checked` | `unchecked` | `indeterminate`) are
 * always derived from that set so checkboxes stay synchronized across groups.
 */

export type ReviewCheckState = 'checked' | 'unchecked' | 'indeterminate'

export type ReviewedSnippets = ReadonlySet<string>

export interface ChecklistFile {
  readonly path: string
  readonly snippetIds: readonly string[]
}

export interface ReviewFileTreeFileNode {
  readonly type: 'file'
  readonly name: string
  readonly path: string
  readonly snippetIds: readonly string[]
}

export interface ReviewFileTreeDirNode {
  readonly type: 'dir'
  readonly name: string
  readonly path: string
  readonly children: readonly ReviewFileTreeNode[]
}

export type ReviewFileTreeNode = ReviewFileTreeFileNode | ReviewFileTreeDirNode

export interface ReviewProgress {
  readonly reviewedCount: number
  readonly totalCount: number
  readonly percent: number
}

/** Collect unique reviewable files from review groups, merging snippet ids in document order. */
export function collectChecklistFiles(
  groups: readonly { readonly blocks: readonly { readonly id: string; readonly path: string }[] }[],
): ChecklistFile[] {
  const order: string[] = []
  const byPath = new Map<string, string[]>()
  for (const group of groups) {
    for (const block of group.blocks) {
      let ids = byPath.get(block.path)
      if (ids === undefined) {
        ids = []
        byPath.set(block.path, ids)
        order.push(block.path)
      }
      if (!ids.includes(block.id)) {
        ids.push(block.id)
      }
    }
  }
  return order.map(path => ({ path, snippetIds: byPath.get(path)! }))
}

/** Derive checkbox tri-state for a list of snippet ids. */
export function getSnippetsCheckState(
  snippetIds: readonly string[],
  reviewed: ReviewedSnippets,
): ReviewCheckState {
  if (snippetIds.length === 0) return 'unchecked'
  let hits = 0
  for (const id of snippetIds) {
    if (reviewed.has(id)) hits += 1
  }
  if (hits === 0) return 'unchecked'
  if (hits === snippetIds.length) return 'checked'
  return 'indeterminate'
}

/** Return a new reviewed set with all `snippetIds` marked reviewed (or unreviewed if already all checked). */
export function toggleSnippetsReviewed(
  reviewed: ReviewedSnippets,
  snippetIds: readonly string[],
): Set<string> {
  const next = new Set(reviewed)
  const allChecked = snippetIds.length > 0 && snippetIds.every(id => next.has(id))
  for (const id of snippetIds) {
    if (allChecked) next.delete(id)
    else next.add(id)
  }
  return next
}

interface MutableDir {
  name: string
  path: string
  dirs: Map<string, MutableDir>
  files: ReviewFileTreeFileNode[]
}

function collapseDir(dir: MutableDir): ReviewFileTreeDirNode {
  let current = dir
  let name = dir.name
  while (current.files.length === 0 && current.dirs.size === 1) {
    const onlyChild = Array.from(current.dirs.values())[0]!
    name = `${name}/${onlyChild.name}`
    current = onlyChild
  }
  const childDirs = Array.from(current.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(collapseDir)
  const childFiles = [...current.files].sort((a, b) => a.name.localeCompare(b.name))
  return {
    type: 'dir',
    name,
    path: current.path,
    children: [...childDirs, ...childFiles],
  }
}

/** Build a sorted, single-child-collapsed review file tree from flat checklist files. */
export function buildReviewFileTree(files: readonly ChecklistFile[]): readonly ReviewFileTreeNode[] {
  const root: MutableDir = { name: '', path: '', dirs: new Map(), files: [] }
  for (const file of files) {
    const normalized = file.path.replace(/^\/+/, '')
    const parts = normalized.split('/').filter(Boolean)
    if (parts.length === 0) continue
    let cursor = root
    for (let i = 0; i < parts.length - 1; i += 1) {
      const seg = parts[i]!
      const nextPath = cursor.path ? `${cursor.path}/${seg}` : seg
      let child = cursor.dirs.get(seg)
      if (child === undefined) {
        child = { name: seg, path: nextPath, dirs: new Map(), files: [] }
        cursor.dirs.set(seg, child)
      }
      cursor = child
    }
    const filename = parts[parts.length - 1]!
    cursor.files.push({
      type: 'file',
      name: filename,
      path: file.path,
      snippetIds: file.snippetIds,
    })
  }

  const topDirs = Array.from(root.dirs.values())
    .sort((a, b) => a.name.localeCompare(b.name))
    .map(collapseDir)
  const topFiles = [...root.files].sort((a, b) => a.name.localeCompare(b.name))
  return [...topDirs, ...topFiles]
}

/** Collect all snippet ids nested under a directory node. */
export function collectTreeSnippetIds(node: ReviewFileTreeNode): string[] {
  if (node.type === 'file') return [...node.snippetIds]
  const out: string[] = []
  for (const child of node.children) {
    out.push(...collectTreeSnippetIds(child))
  }
  return out
}

/** Compute overall review completion progress. */
export function computeReviewProgress(
  files: readonly ChecklistFile[],
  reviewed: ReviewedSnippets,
): ReviewProgress {
  const uniqueIds = new Set<string>()
  for (const file of files) {
    for (const id of file.snippetIds) uniqueIds.add(id)
  }
  const totalCount = uniqueIds.size
  if (totalCount === 0) return { reviewedCount: 0, totalCount: 0, percent: 100 }
  let reviewedCount = 0
  for (const id of uniqueIds) {
    if (reviewed.has(id)) reviewedCount += 1
  }
  return {
    reviewedCount,
    totalCount,
    percent: Math.round((reviewedCount / totalCount) * 100),
  }
}
