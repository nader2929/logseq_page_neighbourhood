// Pure graph logic: no Logseq or DOM imports, so it can be unit tested with `node --test`.

export interface PageNode {
  id: number
  /** Lower-cased page name, as stored in :block/name. */
  name: string
  /** Display name (:block/original-name). */
  title: string
  isJournal: boolean
  uuid: string
}

/** A directed reference: `blockCount` blocks on page `source` reference page `target`. */
export interface Edge {
  source: number
  target: number
  blockCount: number
}

export interface ReferenceGraph {
  /** Canonical pages only (aliases merged into their canonical page). */
  pages: Map<number, PageNode>
  /** Any page id (including alias pages) → canonical page id. */
  canonicalIdOf: Map<number, number>
  /** source page id → target page id → edge */
  outgoing: Map<number, Map<number, Edge>>
  /** Undirected neighbours of each page, used for walking out N hops. */
  neighbours: Map<number, Set<number>>
}

export interface RawGraphData {
  pages: PageNode[]
  /** [sourcePageId, targetPageId, blockCount] */
  references: Array<[number, number, number]>
  /** [pageId, aliasPageId] from :block/alias */
  aliases: Array<[number, number]>
  /** Page ids that are backed by a file. */
  fileBackedIds: Set<number>
}

export const edgeKey = (sourceId: number, targetId: number): string => `${sourceId}>${targetId}`

/**
 * Builds the page-level reference graph. Alias pages are merged into one node
 * per alias group, so a link to an alias counts as a link to the real page.
 */
export function buildReferenceGraph(rawData: RawGraphData): ReferenceGraph {
  const pageById = new Map<number, PageNode>()
  for (const page of rawData.pages) pageById.set(page.id, page)

  // Union-find over alias groups.
  const aliasParent = new Map<number, number>()
  const findGroupRoot = (pageId: number): number => {
    let root = pageId
    while (aliasParent.has(root) && aliasParent.get(root) !== root) root = aliasParent.get(root)!
    // Path compression: point every page on the way directly at the root.
    let current = pageId
    while (current !== root) {
      const next = aliasParent.get(current)!
      aliasParent.set(current, root)
      current = next
    }
    return root
  }
  const aliasDeclarers = new Set<number>()
  for (const [pageId, aliasId] of rawData.aliases) {
    if (!pageById.has(pageId) || !pageById.has(aliasId)) continue
    aliasDeclarers.add(pageId)
    if (!aliasParent.has(pageId)) aliasParent.set(pageId, pageId)
    if (!aliasParent.has(aliasId)) aliasParent.set(aliasId, aliasId)
    const pageRoot = findGroupRoot(pageId)
    const aliasRoot = findGroupRoot(aliasId)
    if (pageRoot !== aliasRoot) aliasParent.set(aliasRoot, pageRoot)
  }

  // Pick a canonical page per group: file-backed first, then the page that
  // declares the alias, then the lowest id (stable).
  const aliasGroups = new Map<number, number[]>()
  for (const pageId of aliasParent.keys()) {
    const root = findGroupRoot(pageId)
    if (!aliasGroups.has(root)) aliasGroups.set(root, [])
    aliasGroups.get(root)!.push(pageId)
  }
  /** Lower sorts first. */
  const canonicalRank = (pageId: number): [number, number, number] => [
    rawData.fileBackedIds.has(pageId) ? 0 : 1,
    aliasDeclarers.has(pageId) ? 0 : 1,
    pageId,
  ]
  const canonicalIdOf = new Map<number, number>()
  for (const members of aliasGroups.values()) {
    const canonicalId = members.reduce((best, candidate) => {
      const bestRank = canonicalRank(best)
      const candidateRank = canonicalRank(candidate)
      for (let i = 0; i < 3; i++) {
        if (bestRank[i] !== candidateRank[i]) return bestRank[i] < candidateRank[i] ? best : candidate
      }
      return best
    })
    for (const member of members) canonicalIdOf.set(member, canonicalId)
  }
  const toCanonical = (pageId: number) => canonicalIdOf.get(pageId) ?? pageId

  const pages = new Map<number, PageNode>()
  for (const page of rawData.pages) {
    canonicalIdOf.set(page.id, toCanonical(page.id))
    if (toCanonical(page.id) === page.id) pages.set(page.id, page)
  }

  const outgoing = new Map<number, Map<number, Edge>>()
  const neighbours = new Map<number, Set<number>>()
  const addNeighbour = (pageId: number, neighbourId: number) => {
    if (!neighbours.has(pageId)) neighbours.set(pageId, new Set())
    neighbours.get(pageId)!.add(neighbourId)
  }
  for (const [rawSourceId, rawTargetId, blockCount] of rawData.references) {
    const sourceId = toCanonical(rawSourceId)
    const targetId = toCanonical(rawTargetId)
    if (sourceId === targetId || !pages.has(sourceId) || !pages.has(targetId)) continue
    if (!outgoing.has(sourceId)) outgoing.set(sourceId, new Map())
    const edgesFromSource = outgoing.get(sourceId)!
    const existingEdge = edgesFromSource.get(targetId)
    if (existingEdge) existingEdge.blockCount += blockCount
    else edgesFromSource.set(targetId, { source: sourceId, target: targetId, blockCount })
    addNeighbour(sourceId, targetId)
    addNeighbour(targetId, sourceId)
  }

  return { pages, canonicalIdOf, outgoing, neighbours }
}

export interface NeighbourhoodOptions {
  hops: number
  includeJournals: boolean
  /** Lower-cased page names to leave out entirely. */
  excludedPageNames: Set<string>
  maxNodes: number
}

export interface Neighbourhood {
  rootId: number
  /** Included page id → hop distance from the root (undirected). */
  hopDistance: Map<number, number>
  /** Every reference between included pages (directed). */
  edges: Edge[]
  /** Number of pages within N hops before the node cap was applied. */
  totalPagesFound: number
  truncated: boolean
}

/**
 * Walks out up to `hops` steps from the root, ignoring edge direction, then
 * returns every directed reference between the pages found. The node cap
 * keeps pages in breadth-first order, so every kept page still has an intact
 * shortest path back to the root.
 */
export function computeNeighbourhood(
  graph: ReferenceGraph,
  openPageId: number,
  options: NeighbourhoodOptions,
): Neighbourhood | null {
  const rootId = graph.canonicalIdOf.get(openPageId) ?? openPageId
  if (!graph.pages.has(rootId)) return null

  const isIncluded = (pageId: number) => {
    const page = graph.pages.get(pageId)
    if (!page) return false
    if (!options.includeJournals && page.isJournal) return false
    return !options.excludedPageNames.has(page.name)
  }

  const hopDistance = new Map<number, number>([[rootId, 0]])
  const visitOrder: number[] = [rootId]
  let frontier = [rootId]
  for (let hop = 1; hop <= options.hops && frontier.length; hop++) {
    const nextFrontier: number[] = []
    for (const pageId of frontier) {
      for (const neighbourId of graph.neighbours.get(pageId) ?? []) {
        if (hopDistance.has(neighbourId) || !isIncluded(neighbourId)) continue
        hopDistance.set(neighbourId, hop)
        visitOrder.push(neighbourId)
        nextFrontier.push(neighbourId)
      }
    }
    frontier = nextFrontier
  }

  const totalPagesFound = visitOrder.length
  const nodeCap = Math.max(1, options.maxNodes)
  const truncated = totalPagesFound > nodeCap
  if (truncated) {
    for (const pageId of visitOrder.slice(nodeCap)) hopDistance.delete(pageId)
  }

  const edges: Edge[] = []
  for (const sourceId of hopDistance.keys()) {
    for (const [targetId, edge] of graph.outgoing.get(sourceId) ?? []) {
      if (hopDistance.has(targetId)) edges.push(edge)
    }
  }

  return { rootId, hopDistance, edges, totalPagesFound, truncated }
}

export interface PathHighlight {
  pageIds: Set<number>
  /** Keys (see edgeKey) of the edges on a shortest path. */
  edgeKeys: Set<string>
}

/**
 * Every page and reference lying on some shortest (undirected) path between
 * `targetId` and the neighbourhood's root.
 */
export function shortestPathHighlight(neighbourhood: Neighbourhood, targetId: number): PathHighlight {
  const pageIds = new Set<number>()
  const edgeKeys = new Set<string>()
  const { hopDistance, edges } = neighbourhood
  const pathLength = hopDistance.get(targetId)
  if (pathLength === undefined) return { pageIds, edgeKeys }

  const neighbours = new Map<number, Set<number>>()
  for (const edge of edges) {
    if (!neighbours.has(edge.source)) neighbours.set(edge.source, new Set())
    if (!neighbours.has(edge.target)) neighbours.set(edge.target, new Set())
    neighbours.get(edge.source)!.add(edge.target)
    neighbours.get(edge.target)!.add(edge.source)
  }

  // BFS distances from the target, within the neighbourhood.
  const distanceFromTarget = new Map<number, number>([[targetId, 0]])
  let frontier = [targetId]
  while (frontier.length) {
    const nextFrontier: number[] = []
    for (const pageId of frontier) {
      const distance = distanceFromTarget.get(pageId)!
      if (distance >= pathLength) continue
      for (const neighbourId of neighbours.get(pageId) ?? []) {
        if (distanceFromTarget.has(neighbourId)) continue
        distanceFromTarget.set(neighbourId, distance + 1)
        nextFrontier.push(neighbourId)
      }
    }
    frontier = nextFrontier
  }

  // A page is on a shortest path iff its distances to both ends add up to the path length.
  const isOnShortestPath = (pageId: number) => {
    const fromRoot = hopDistance.get(pageId)
    const fromTarget = distanceFromTarget.get(pageId)
    return fromRoot !== undefined && fromTarget !== undefined && fromRoot + fromTarget === pathLength
  }
  for (const pageId of distanceFromTarget.keys()) if (isOnShortestPath(pageId)) pageIds.add(pageId)

  for (const edge of edges) {
    if (!pageIds.has(edge.source) || !pageIds.has(edge.target)) continue
    const sourceHops = hopDistance.get(edge.source)!
    const targetHops = hopDistance.get(edge.target)!
    if (Math.abs(sourceHops - targetHops) === 1) edgeKeys.add(edgeKey(edge.source, edge.target))
  }
  return { pageIds, edgeKeys }
}
