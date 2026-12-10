import { edgeKey, type Neighbourhood, type PageNode, type PathHighlight } from './neighbourhood.ts'
import { hopLabel, type NeighbourhoodView, type ViewCallbacks } from './view.ts'

/** Connections shown per row before the rest collapse into a "+k" chip. */
const MAX_CONNECTION_CHIPS = 4

interface ConnectionChip {
  element: HTMLElement
  /** The edges this chip stands for (one, or two when both pages link to each other). */
  edgeKeys: string[]
}

/**
 * The same neighbourhood as the graph, grouped by hop distance. Each page lists
 * the pages one hop closer to the open page that connect it, with the direction
 * of each reference: "→ X" this page links to X, "← X" X links to this page.
 */
export class ListView implements NeighbourhoodView {
  private container: HTMLElement
  private callbacks: ViewCallbacks
  private rowById = new Map<number, HTMLElement>()
  private chips: ConnectionChip[] = []

  constructor(container: HTMLElement, callbacks: ViewCallbacks) {
    this.container = container
    this.callbacks = callbacks
    container.addEventListener('mouseleave', () => callbacks.onHover(null))
  }

  setData(neighbourhood: Neighbourhood, pages: Map<number, PageNode>): void {
    const { hopDistance, edges } = neighbourhood
    const titleOf = (pageId: number) => pages.get(pageId)?.title ?? String(pageId)
    const existingEdgeKeys = new Set(edges.map((edge) => edgeKey(edge.source, edge.target)))

    // Undirected neighbours inside the neighbourhood.
    const neighbours = new Map<number, Set<number>>()
    for (const edge of edges) {
      if (!neighbours.has(edge.source)) neighbours.set(edge.source, new Set())
      if (!neighbours.has(edge.target)) neighbours.set(edge.target, new Set())
      neighbours.get(edge.source)!.add(edge.target)
      neighbours.get(edge.target)!.add(edge.source)
    }

    const pageIdsByHop = new Map<number, number[]>()
    for (const [pageId, hops] of hopDistance) {
      if (!pageIdsByHop.has(hops)) pageIdsByHop.set(hops, [])
      pageIdsByHop.get(hops)!.push(pageId)
    }

    this.rowById.clear()
    this.chips = []
    const fragment = document.createDocumentFragment()

    for (const hops of [...pageIdsByHop.keys()].sort((a, b) => a - b)) {
      /** Neighbours one hop closer to the open page: the pages this one is reached through. */
      const closerNeighboursOf = (pageId: number) =>
        [...(neighbours.get(pageId) ?? [])].filter((neighbourId) => hopDistance.get(neighbourId) === hops - 1)
      // Best-connected pages first, then alphabetically.
      const pageIds = pageIdsByHop
        .get(hops)!
        .sort((a, b) => closerNeighboursOf(b).length - closerNeighboursOf(a).length || titleOf(a).localeCompare(titleOf(b)))

      const section = document.createElement('section')
      const heading = document.createElement('h4')
      heading.textContent = hops === 0 ? 'Open page' : `${hopLabel(hops)} · ${pageIds.length}`
      section.append(heading)

      for (const pageId of pageIds) {
        const row = document.createElement('div')
        row.className = 'row'
        row.dataset.id = String(pageId)
        row.tabIndex = 0

        const nameElement = document.createElement('span')
        nameElement.className = 'name'
        nameElement.textContent = titleOf(pageId)
        nameElement.title = titleOf(pageId)
        row.append(nameElement)

        const closerNeighbours = closerNeighboursOf(pageId).sort((a, b) => titleOf(a).localeCompare(titleOf(b)))
        if (closerNeighbours.length) {
          const connections = document.createElement('span')
          connections.className = 'via'
          for (const neighbourId of closerNeighbours.slice(0, MAX_CONNECTION_CHIPS)) {
            const pageLinksToNeighbour = existingEdgeKeys.has(edgeKey(pageId, neighbourId))
            const neighbourLinksToPage = existingEdgeKeys.has(edgeKey(neighbourId, pageId))
            const chip = document.createElement('span')
            chip.className = 'chip'
            const arrow = pageLinksToNeighbour && neighbourLinksToPage ? '↔' : pageLinksToNeighbour ? '→' : '←'
            chip.textContent = `${arrow} ${titleOf(neighbourId)}`
            chip.title =
              pageLinksToNeighbour && neighbourLinksToPage
                ? `${titleOf(pageId)} and ${titleOf(neighbourId)} link to each other`
                : pageLinksToNeighbour
                  ? `${titleOf(pageId)} links to ${titleOf(neighbourId)}`
                  : `${titleOf(neighbourId)} links to ${titleOf(pageId)}`
            const chipEdgeKeys: string[] = []
            if (pageLinksToNeighbour) chipEdgeKeys.push(edgeKey(pageId, neighbourId))
            if (neighbourLinksToPage) chipEdgeKeys.push(edgeKey(neighbourId, pageId))
            this.chips.push({ element: chip, edgeKeys: chipEdgeKeys })
            connections.append(chip)
          }
          if (closerNeighbours.length > MAX_CONNECTION_CHIPS) {
            const moreChip = document.createElement('span')
            moreChip.className = 'chip more'
            moreChip.textContent = `+${closerNeighbours.length - MAX_CONNECTION_CHIPS}`
            moreChip.title = closerNeighbours.slice(MAX_CONNECTION_CHIPS).map(titleOf).join(', ')
            connections.append(moreChip)
          }
          row.append(connections)
        }

        row.addEventListener('mouseenter', () => this.callbacks.onHover(pageId))
        row.addEventListener('focus', () => this.callbacks.onHover(pageId))
        row.addEventListener('click', (event) => this.callbacks.onOpen(pageId, event.shiftKey))
        row.addEventListener('keydown', (event) => {
          if (event.key === 'Enter') this.callbacks.onOpen(pageId, event.shiftKey)
        })
        this.rowById.set(pageId, row)
        section.append(row)
      }
      fragment.append(section)
    }

    this.container.replaceChildren(fragment)
  }

  setHighlight(hoveredId: number | null, highlight: PathHighlight | null): void {
    this.container.classList.toggle('highlighting', !!highlight)
    for (const [pageId, row] of this.rowById) {
      row.classList.toggle('hovered', pageId === hoveredId)
      row.classList.toggle('on-path', !!highlight?.pageIds.has(pageId))
    }
    for (const chip of this.chips) {
      const isOnPath = !!highlight && chip.edgeKeys.some((key) => highlight.edgeKeys.has(key))
      chip.element.classList.toggle('on-path', isOnPath)
    }
  }

  setVisible(visible: boolean): void {
    this.container.hidden = !visible
  }
}
