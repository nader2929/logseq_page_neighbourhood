import ForceGraph, { type NodeObject } from 'force-graph'
import { edgeKey, type Neighbourhood, type PageNode, type PathHighlight } from './neighbourhood.ts'
import { withAlpha, type Palette } from './theme.ts'
import { escapeHtml, hopLabel, type NeighbourhoodView, type ViewCallbacks } from './view.ts'

interface GraphNode extends NodeObject {
  id: number
  title: string
  /** Hop distance from the open page. */
  hops: number
}

interface GraphLink {
  // force-graph replaces the ids with the node objects once the data is loaded.
  source: number | GraphNode
  target: number | GraphNode
  key: string
  blockCount: number
  curvature: number
}

const NODE_REL_SIZE = 4
const nodeSize = (node: GraphNode) => (node.hops === 0 ? 5 : node.hops === 1 ? 2 : 1)
const nodeRadius = (node: GraphNode) => Math.sqrt(nodeSize(node)) * NODE_REL_SIZE
const linkEndId = (end: number | GraphNode) => (typeof end === 'number' ? end : end.id)
const truncate = (text: string, maxLength = 28) =>
  text.length > maxLength ? text.slice(0, maxLength - 1) + '…' : text

export class GraphView implements NeighbourhoodView {
  private container: HTMLElement
  private forceGraph: ForceGraph<GraphNode, GraphLink>
  private nodeById = new Map<number, GraphNode>()
  private titleById = new Map<number, string>()
  private hoveredId: number | null = null
  private highlight: PathHighlight | null = null
  private palette: Palette
  private zoomToFitOnStop = false
  private isVisible = true

  constructor(container: HTMLElement, callbacks: ViewCallbacks, palette: Palette) {
    this.container = container
    this.palette = palette
    this.forceGraph = new ForceGraph<GraphNode, GraphLink>(container)
      .backgroundColor('rgba(0,0,0,0)')
      .nodeId('id')
      .nodeRelSize(NODE_REL_SIZE)
      .nodeVal(nodeSize)
      .nodeLabel((node) => `<b>${escapeHtml(node.title)}</b><br>${hopLabel(node.hops)}`)
      .nodeCanvasObjectMode(() => 'after')
      .nodeCanvasObject((node, context, globalScale) => this.drawLabel(node, context, globalScale))
      .linkCurvature((link) => link.curvature)
      .linkDirectionalArrowRelPos(1)
      .linkLabel((link) => {
        const sourceTitle = escapeHtml(this.titleById.get(linkEndId(link.source)) ?? '')
        const targetTitle = escapeHtml(this.titleById.get(linkEndId(link.target)) ?? '')
        const blocks = `${link.blockCount} referencing block${link.blockCount === 1 ? '' : 's'}`
        return `${sourceTitle} → ${targetTitle}<br>${blocks}`
      })
      .cooldownTicks(200)
      .onEngineStop(() => {
        if (this.zoomToFitOnStop) {
          this.zoomToFitOnStop = false
          this.forceGraph.zoomToFit(400, 24)
        }
      })
      .onNodeHover((node) => {
        container.style.cursor = node ? 'pointer' : ''
        callbacks.onHover(node ? node.id : null)
      })
      .onNodeClick((node, event) => callbacks.onOpen(node.id, event.shiftKey))
      .onNodeDragEnd((node) => {
        // Keep the open page anchored in the middle.
        if (node.hops === 0) {
          node.fx = 0
          node.fy = 0
        }
      })
    this.forceGraph.d3Force('charge')?.strength?.(-110)
    this.forceGraph.d3Force('link')?.distance?.(45)
    this.applyStyles()

    new ResizeObserver(() => {
      this.forceGraph.width(container.clientWidth).height(container.clientHeight)
    }).observe(container)
  }

  setData(neighbourhood: Neighbourhood, pages: Map<number, PageNode>): void {
    const nextNodeById = new Map<number, GraphNode>()
    this.titleById.clear()
    for (const [id, hops] of neighbourhood.hopDistance) {
      const title = pages.get(id)?.title ?? String(id)
      this.titleById.set(id, title)
      // Reuse node objects so positions stay stable when N or the data changes.
      const node: GraphNode = this.nodeById.get(id) ?? { id, title, hops }
      node.title = title
      node.hops = hops
      if (hops === 0) {
        node.fx = 0
        node.fy = 0
      } else {
        node.fx = undefined
        node.fy = undefined
      }
      nextNodeById.set(id, node)
    }
    this.nodeById = nextNodeById

    const existingEdgeKeys = new Set(neighbourhood.edges.map((edge) => edgeKey(edge.source, edge.target)))
    const links: GraphLink[] = neighbourhood.edges.map((edge) => ({
      source: edge.source,
      target: edge.target,
      key: edgeKey(edge.source, edge.target),
      blockCount: edge.blockCount,
      // Two references in opposite directions curve apart so both arrows show.
      curvature: existingEdgeKeys.has(edgeKey(edge.target, edge.source)) ? 0.25 : 0,
    }))

    this.hoveredId = null
    this.highlight = null
    this.zoomToFitOnStop = true
    this.forceGraph.graphData({ nodes: [...nextNodeById.values()], links })
    this.applyStyles()
  }

  setHighlight(hoveredId: number | null, highlight: PathHighlight | null): void {
    this.hoveredId = hoveredId
    this.highlight = highlight
    this.applyStyles()
  }

  setPalette(palette: Palette): void {
    this.palette = palette
    this.applyStyles()
  }

  setVisible(visible: boolean): void {
    if (visible === this.isVisible) return
    this.isVisible = visible
    this.container.hidden = !visible
    if (visible) {
      this.forceGraph.width(this.container.clientWidth).height(this.container.clientHeight)
      this.forceGraph.resumeAnimation()
    } else {
      this.forceGraph.pauseAnimation()
    }
  }

  private nodeColour(node: GraphNode): string {
    const { palette, highlight } = this
    if (highlight && node.id === this.hoveredId) return palette.highlight
    if (node.hops === 0) {
      return highlight && !highlight.pageIds.has(node.id) ? withAlpha(palette.rootNode, 0.3) : palette.rootNode
    }
    if (highlight) {
      return highlight.pageIds.has(node.id) ? withAlpha(palette.highlight, 0.85) : withAlpha(palette.node, 0.15)
    }
    // Fade nodes the further they are from the open page.
    return withAlpha(palette.node, Math.max(0.35, 1 - (node.hops - 1) * 0.17))
  }

  private isLinkHighlighted(link: GraphLink): boolean {
    return !!this.highlight?.edgeKeys.has(link.key)
  }

  private linkColour(link: GraphLink): string {
    const { palette } = this
    if (this.highlight) return this.isLinkHighlighted(link) ? palette.highlight : withAlpha(palette.muted, 0.12)
    return withAlpha(palette.muted, 0.55)
  }

  /** Re-assigning accessors makes force-graph redraw even after the simulation has cooled. */
  private applyStyles(): void {
    this.forceGraph
      .nodeColor((node) => this.nodeColour(node))
      .linkColor((link) => this.linkColour(link))
      .linkWidth((link) => (this.isLinkHighlighted(link) ? 2.5 : 1))
      .linkDirectionalArrowLength((link) => (this.isLinkHighlighted(link) ? 7 : 5))
      .linkDirectionalArrowColor((link) => this.linkColour(link))
  }

  private drawLabel(node: GraphNode, context: CanvasRenderingContext2D, globalScale: number): void {
    const { palette, highlight } = this
    const isRoot = node.hops === 0
    const isEmphasised = node.id === this.hoveredId || (highlight?.pageIds.has(node.id) ?? false)
    // Far-away labels only appear once zoomed in, to keep the graph readable.
    if (!(node.hops <= 1 || isEmphasised || globalScale >= 1.8)) return
    const fontSize = (isRoot ? 12 : 10.5) / globalScale
    const label = isEmphasised ? node.title : truncate(node.title)
    const labelX = node.x ?? 0
    const labelY = (node.y ?? 0) + nodeRadius(node) + 2 / globalScale
    context.font = `${isRoot || isEmphasised ? 600 : 400} ${fontSize}px ${palette.fontFamily}`
    context.textAlign = 'center'
    context.textBaseline = 'top'
    context.lineJoin = 'round'
    context.lineWidth = 3 / globalScale
    context.strokeStyle = withAlpha(palette.background, 0.9)
    context.strokeText(label, labelX, labelY)
    context.fillStyle = highlight && !isEmphasised && !isRoot ? withAlpha(palette.text, 0.3) : palette.text
    context.fillText(label, labelX, labelY)
  }
}
