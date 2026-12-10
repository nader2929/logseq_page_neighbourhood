import type { SettingSchemaDesc } from '@logseq/libs/dist/LSPlugin'

export type ViewMode = 'graph' | 'list'

export interface Settings {
  hops: number
  includeJournals: boolean
  excludedPageNames: Set<string>
  maxNodes: number
  view: ViewMode
  panelEnabled: boolean
}

// Logseq's built-in pages (logseq.db.default): task markers and priorities are
// stored as references on every task block, which would turn them into hubs
// that connect almost everything within two hops.
const DEFAULT_EXCLUDED_PAGES =
  'todo, doing, done, later, now, wait, waiting, canceled, cancelled, in-progress, a, b, c, card, contents, favorites'

// The keys below are what Logseq stores in the plugin's settings file: renaming
// one would drop the user's saved value.
export const settingsSchema: SettingSchemaDesc[] = [
  {
    key: 'hops',
    type: 'number',
    default: 2,
    title: 'Hops (N)',
    description: 'How many reference hops away from the open page to include (1–5).',
  },
  {
    key: 'view',
    type: 'enum',
    enumChoices: ['graph', 'list'],
    enumPicker: 'radio',
    default: 'graph',
    title: 'View',
    description: 'Show the neighbourhood as a force graph or as a list grouped by hop distance.',
  },
  {
    key: 'includeJournals',
    type: 'boolean',
    default: false,
    title: 'Include journal pages',
    description:
      'Journal days tend to link to many unrelated pages. When off, they are left out (unless the open page is itself a journal).',
  },
  {
    key: 'excludedPages',
    type: 'string',
    default: DEFAULT_EXCLUDED_PAGES,
    title: 'Excluded pages',
    description:
      "Comma-separated page names to leave out. The defaults are Logseq's built-in task-marker and priority pages, which every TODO/DONE block references.",
  },
  {
    key: 'maxNodes',
    type: 'number',
    default: 300,
    title: 'Maximum pages shown',
    description: 'Pages closest to the open page are kept when the neighbourhood is larger than this.',
  },
]

const clampInt = (value: unknown, min: number, max: number, fallback: number) => {
  const rounded = Math.round(Number(value))
  return Number.isFinite(rounded) ? Math.min(max, Math.max(min, rounded)) : fallback
}

export function readSettings(): Settings {
  const stored = (logseq.settings ?? {}) as Record<string, unknown>
  const excludedPagesText = typeof stored.excludedPages === 'string' ? stored.excludedPages : DEFAULT_EXCLUDED_PAGES
  return {
    hops: clampInt(stored.hops, 1, 5, 2),
    includeJournals: stored.includeJournals === true,
    excludedPageNames: new Set(
      excludedPagesText
        .split(',')
        .map((pageName) => pageName.trim().toLowerCase())
        .filter(Boolean),
    ),
    maxNodes: clampInt(stored.maxNodes, 10, 5000, 300),
    view: stored.view === 'list' ? 'list' : 'graph',
    panelEnabled: stored.panelEnabled !== false,
  }
}
