import type { PageNode, RawGraphData } from './neighbourhood.ts'

// Datalog queries run against the graph's DataScript DB via logseq.DB.datascriptQuery.

const PAGES_QUERY = `
[:find ?page ?name ?title ?journal ?uuid
 :where
 [?page :block/name ?name]
 [(get-else $ ?page :block/original-name ?name) ?title]
 [(get-else $ ?page :block/journal? false) ?journal]
 [(get-else $ ?page :block/uuid "") ?uuid-value]
 [(str ?uuid-value) ?uuid]]`

const FILE_BACKED_QUERY = `
[:find ?page
 :where
 [?page :block/name]
 [?page :block/file]]`

const ALIAS_QUERY = `
[:find ?page ?alias
 :where
 [?page :block/alias ?alias]]`

// One row per (source page, target page): any block on ?source whose stored
// references (:block/refs) include the page ?target, counted by block.
const REFERENCES_QUERY = `
[:find ?source ?target (count ?block)
 :where
 [?block :block/page ?source]
 [?block :block/refs ?target]
 [?target :block/name]]`

async function runQuery<Row>(datalog: string): Promise<Row[]> {
  const result = await logseq.DB.datascriptQuery<Row[] | null>(datalog)
  return Array.isArray(result) ? result : []
}

export async function fetchGraphData(): Promise<RawGraphData> {
  const [pageRows, fileBackedRows, aliasRows, referenceRows] = await Promise.all([
    runQuery<[number, string, string, boolean, string]>(PAGES_QUERY),
    runQuery<[number]>(FILE_BACKED_QUERY),
    runQuery<[number, number]>(ALIAS_QUERY),
    runQuery<[number, number, number]>(REFERENCES_QUERY),
  ])

  const pages: PageNode[] = pageRows.map(([id, name, title, isJournal, uuid]) => ({
    id,
    name,
    title: title || name,
    isJournal: isJournal === true,
    uuid,
  }))

  return {
    pages,
    references: referenceRows,
    aliases: aliasRows,
    fileBackedIds: new Set(fileBackedRows.map(([id]) => id)),
  }
}

/**
 * The page id of whatever is open in the main view, or null when it isn't a
 * page (journals home, all pages, whiteboards…). Zooming into a block counts
 * as being on that block's page.
 */
export async function currentPageId(): Promise<number | null> {
  const openEntity = (await logseq.Editor.getCurrentPage()) as
    | { id?: number; name?: string; page?: { id?: number } }
    | null
  if (!openEntity) return null
  // A zoomed-in block has no name but points at its page.
  if (openEntity.name === undefined && openEntity.page?.id) return openEntity.page.id
  return typeof openEntity.id === 'number' ? openEntity.id : null
}

/** Attributes whose changes can alter the page-reference graph. */
const REFERENCE_ATTRIBUTE_PATTERN = /(refs|name|alias|page|journal|file)$/i

/** Whether a DB:changed payload might have changed page references. */
export function mayAffectReferences(txData: unknown): boolean {
  if (!Array.isArray(txData) || txData.length === 0) return true
  return txData.some((datom) => {
    if (!Array.isArray(datom)) return true
    const attribute = String(datom[1] ?? '')
    return REFERENCE_ATTRIBUTE_PATTERN.test(attribute)
  })
}
