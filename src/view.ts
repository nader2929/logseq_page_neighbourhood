import type { Neighbourhood, PageNode, PathHighlight } from './neighbourhood.ts'

/** What the graph and list views report back to the controller. */
export interface ViewCallbacks {
  onHover(pageId: number | null): void
  /** inSidebar: open in Logseq's right sidebar instead of navigating. */
  onOpen(pageId: number, inSidebar: boolean): void
}

/** Both views render the same neighbourhood data; only the presentation differs. */
export interface NeighbourhoodView {
  setData(neighbourhood: Neighbourhood, pages: Map<number, PageNode>): void
  setHighlight(hoveredId: number | null, highlight: PathHighlight | null): void
  setVisible(visible: boolean): void
}

const HTML_ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }

export const escapeHtml = (text: string): string => text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!)

export const hopLabel = (hops: number): string => (hops === 0 ? 'open page' : hops === 1 ? '1 hop' : `${hops} hops`)
