import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildReferenceGraph,
  computeNeighbourhood,
  edgeKey,
  shortestPathHighlight,
  type NeighbourhoodOptions,
  type PageNode,
  type RawGraphData,
} from './neighbourhood.ts'

const makePage = (id: number, name: string, isJournal = false): PageNode => ({
  id,
  name,
  title: name.toUpperCase(),
  isJournal,
  uuid: `uuid-${id}`,
})

const makeOptions = (hops: number, overrides: Partial<NeighbourhoodOptions> = {}): NeighbourhoodOptions => ({
  hops,
  includeJournals: true,
  excludedPageNames: new Set<string>(),
  maxNodes: 1000,
  ...overrides,
})

// 1:a → 2:b → 3:c → 4:d, plus 5:e → 1:a, and 2:b ↔ 6:f
const chainData = (): RawGraphData => ({
  pages: [makePage(1, 'a'), makePage(2, 'b'), makePage(3, 'c'), makePage(4, 'd'), makePage(5, 'e'), makePage(6, 'f')],
  references: [
    [1, 2, 1],
    [2, 3, 2],
    [3, 4, 1],
    [5, 1, 1],
    [2, 6, 1],
    [6, 2, 1],
  ],
  aliases: [],
  fileBackedIds: new Set(),
})

test('walks out N hops ignoring direction', () => {
  const graph = buildReferenceGraph(chainData())
  const oneHop = computeNeighbourhood(graph, 1, makeOptions(1))!
  assert.deepEqual([...oneHop.hopDistance.entries()].sort(), [[1, 0], [2, 1], [5, 1]])

  const twoHops = computeNeighbourhood(graph, 1, makeOptions(2))!
  assert.equal(twoHops.hopDistance.get(3), 2)
  assert.equal(twoHops.hopDistance.get(6), 2)
  assert.equal(twoHops.hopDistance.has(4), false)
})

test('keeps every directed reference between included pages', () => {
  const graph = buildReferenceGraph(chainData())
  const neighbourhood = computeNeighbourhood(graph, 1, makeOptions(2))!
  const keys = new Set(neighbourhood.edges.map((edge) => edgeKey(edge.source, edge.target)))
  assert.deepEqual(keys, new Set(['1>2', '2>3', '5>1', '2>6', '6>2']))
  assert.equal(neighbourhood.edges.find((edge) => edge.source === 2 && edge.target === 3)!.blockCount, 2)
})

test('merges alias pages into the canonical page', () => {
  const rawData = chainData()
  rawData.pages.push(makePage(7, 'b-alias'))
  rawData.aliases.push([2, 7])
  rawData.fileBackedIds.add(2)
  rawData.references.push([4, 7, 1]) // d links to b via its alias
  const graph = buildReferenceGraph(rawData)
  assert.equal(graph.pages.has(7), false)
  assert.equal(graph.canonicalIdOf.get(7), 2)
  const neighbourhood = computeNeighbourhood(graph, 7, makeOptions(1))! // opening the alias page
  assert.equal(neighbourhood.rootId, 2)
  assert.ok(neighbourhood.edges.some((edge) => edge.source === 4 && edge.target === 2))
})

test('skips journals and excluded pages, but never the root', () => {
  const rawData = chainData()
  rawData.pages[1] = makePage(2, 'b', true)
  const graph = buildReferenceGraph(rawData)
  const withoutJournals = computeNeighbourhood(graph, 1, makeOptions(3, { includeJournals: false }))!
  assert.equal(withoutJournals.hopDistance.has(2), false)
  assert.equal(withoutJournals.hopDistance.has(3), false) // only reachable through b

  const fromJournal = computeNeighbourhood(graph, 2, makeOptions(1, { includeJournals: false }))!
  assert.equal(fromJournal.hopDistance.get(2), 0)

  const withExcluded = computeNeighbourhood(
    buildReferenceGraph(chainData()),
    1,
    makeOptions(2, { excludedPageNames: new Set(['b']) }),
  )!
  assert.deepEqual([...withExcluded.hopDistance.keys()].sort(), [1, 5])
})

test('node cap keeps pages closest to the root', () => {
  const graph = buildReferenceGraph(chainData())
  const capped = computeNeighbourhood(graph, 1, makeOptions(3, { maxNodes: 3 }))!
  assert.equal(capped.truncated, true)
  assert.equal(capped.totalPagesFound, 6)
  assert.deepEqual([...capped.hopDistance.values()].sort(), [0, 1, 1])
})

test('highlights all shortest paths, regardless of direction', () => {
  // root 1 reaches 4 via 2 or via 3 (diamond), plus a longer detour 1-5-6-4.
  const rawData: RawGraphData = {
    pages: [1, 2, 3, 4, 5, 6].map((id) => makePage(id, `p${id}`)),
    references: [
      [1, 2, 1],
      [3, 1, 1],
      [2, 4, 1],
      [4, 3, 1],
      [1, 5, 1],
      [5, 6, 1],
      [6, 4, 1],
    ],
    aliases: [],
    fileBackedIds: new Set(),
  }
  const neighbourhood = computeNeighbourhood(buildReferenceGraph(rawData), 1, makeOptions(3))!
  const highlight = shortestPathHighlight(neighbourhood, 4)
  assert.deepEqual([...highlight.pageIds].sort(), [1, 2, 3, 4])
  assert.deepEqual([...highlight.edgeKeys].sort(), ['1>2', '2>4', '3>1', '4>3'])

  const rootHighlight = shortestPathHighlight(neighbourhood, 1)
  assert.deepEqual([...rootHighlight.pageIds], [1])
  assert.equal(rootHighlight.edgeKeys.size, 0)
})
