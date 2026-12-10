import '@logseq/libs'
import './style.css'
import { currentPageId, fetchGraphData, mayAffectReferences } from './data.ts'
import { GraphView } from './graphView.ts'
import { ListView } from './listView.ts'
import {
  buildReferenceGraph,
  computeNeighbourhood,
  shortestPathHighlight,
  type Neighbourhood,
  type ReferenceGraph,
} from './neighbourhood.ts'
import { readSettings, settingsSchema, type Settings, type ViewMode } from './settings.ts'
import { readPalette, syncHostTheme } from './theme.ts'
import type { NeighbourhoodView, ViewCallbacks } from './view.ts'

const elementById = <T extends HTMLElement>(id: string) => document.getElementById(id) as T

const ui = {
  rootTitle: elementById('root-title'),
  hopsLabel: elementById('hops'),
  hopsDecrease: elementById<HTMLButtonElement>('hops-down'),
  hopsIncrease: elementById<HTMLButtonElement>('hops-up'),
  graphModeButton: elementById<HTMLButtonElement>('view-graph'),
  listModeButton: elementById<HTMLButtonElement>('view-list'),
  journalsCheckbox: elementById<HTMLInputElement>('journals'),
  refreshButton: elementById<HTMLButtonElement>('refresh'),
  graphContainer: elementById('graph'),
  listContainer: elementById('list'),
  message: elementById('message'),
  status: elementById('status'),
}

const state = {
  settings: null as unknown as Settings,
  referenceGraph: null as ReferenceGraph | null,
  /** Bumped whenever the DB changes in a way that may affect references. */
  dataVersion: 0,
  /** The dataVersion that referenceGraph was built from. */
  loadedVersion: -1,
  pendingLoad: null as Promise<void> | null,
  /** The page open in Logseq (may be an alias; the neighbourhood's root is the canonical page). */
  openPageId: null as number | null,
  neighbourhood: null as Neighbourhood | null,
  hoveredId: null as number | null,
  panelShown: false,
  /** Set while the plugin itself hides the panel, to tell it apart from the user closing it. */
  isHidingPanel: false,
  /** Lets an update drop its result once a newer one (e.g. a later route change) has started. */
  latestUpdateId: 0,
  /** Which neighbourhood each view last rendered, so switching views doesn't re-render. */
  renderedNeighbourhood: new Map<ViewMode, Neighbourhood | null>(),
}

let views: Record<ViewMode, NeighbourhoodView>
let graphView: GraphView

// ---------------------------------------------------------------- data

async function ensureReferenceGraph(): Promise<void> {
  while (state.loadedVersion !== state.dataVersion || !state.referenceGraph) {
    if (!state.pendingLoad) {
      const requestedVersion = state.dataVersion
      state.pendingLoad = fetchGraphData()
        .then((rawData) => {
          state.referenceGraph = buildReferenceGraph(rawData)
          state.loadedVersion = requestedVersion
        })
        .finally(() => {
          state.pendingLoad = null
        })
    }
    await state.pendingLoad
  }
}

function recomputeNeighbourhood(): void {
  const { referenceGraph, openPageId, settings } = state
  state.neighbourhood =
    referenceGraph && openPageId !== null ? computeNeighbourhood(referenceGraph, openPageId, settings) : null
  state.hoveredId = null
}

// ---------------------------------------------------------------- panel

function setPanelShown(show: boolean): void {
  if (show === state.panelShown) return
  state.panelShown = show
  if (show) {
    logseq.showMainUI({ autoFocus: false })
  } else {
    state.isHidingPanel = true
    try {
      logseq.hideMainUI({ restoreEditingCursor: false })
    } finally {
      state.isHidingPanel = false
    }
  }
}

/** Re-reads the open page and redraws. The main entry point for most events. */
async function updateForOpenPage(): Promise<void> {
  const updateId = ++state.latestUpdateId
  const isSuperseded = () => updateId !== state.latestUpdateId

  const pageId = await currentPageId()
  if (isSuperseded()) return
  state.openPageId = pageId

  if (pageId === null || !state.settings.panelEnabled) {
    setPanelShown(false)
    return
  }
  setPanelShown(true)

  if (!state.referenceGraph) showMessage('Loading references…')
  try {
    await ensureReferenceGraph()
  } catch (error) {
    console.error('[page-neighbourhood] failed to load references', error)
    showMessage('Could not load references. See the developer console.')
    return
  }
  if (isSuperseded()) return

  recomputeNeighbourhood()
  // A page created after the last load isn't in the graph yet: reload once.
  if (!state.neighbourhood) {
    state.dataVersion++
    await ensureReferenceGraph()
    if (isSuperseded()) return
    recomputeNeighbourhood()
  }
  render()
}

// ---------------------------------------------------------------- rendering

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`

function showMessage(text: string): void {
  ui.message.textContent = text
  ui.message.hidden = false
  views.graph.setVisible(false)
  views.list.setVisible(false)
}

function render(): void {
  const { neighbourhood, referenceGraph, settings } = state
  ui.hopsLabel.textContent = plural(settings.hops, 'hop')
  ui.hopsDecrease.disabled = settings.hops <= 1
  ui.hopsIncrease.disabled = settings.hops >= 5
  ui.journalsCheckbox.checked = settings.includeJournals
  ui.graphModeButton.classList.toggle('active', settings.view === 'graph')
  ui.listModeButton.classList.toggle('active', settings.view === 'list')
  ui.graphModeButton.setAttribute('aria-pressed', String(settings.view === 'graph'))
  ui.listModeButton.setAttribute('aria-pressed', String(settings.view === 'list'))

  if (!neighbourhood || !referenceGraph) {
    ui.rootTitle.textContent = ''
    ui.status.textContent = ''
    showMessage('This page is not in the graph yet.')
    return
  }

  const rootPage = referenceGraph.pages.get(neighbourhood.rootId)
  ui.rootTitle.textContent = rootPage?.title ?? ''
  ui.rootTitle.title = rootPage?.title ?? ''

  const pagesShown = neighbourhood.hopDistance.size
  const neighbourCount = pagesShown - 1
  const summary = `${plural(neighbourCount, 'page')} · ${plural(neighbourhood.edges.length, 'reference')}`
  ui.status.textContent = neighbourhood.truncated
    ? `${summary} · showing the closest ${pagesShown} of ${neighbourhood.totalPagesFound} (limit in settings)`
    : summary

  if (neighbourCount === 0) {
    showMessage('No references to or from this page within the current settings.')
    return
  }

  ui.message.hidden = true
  const activeMode = settings.view
  const inactiveMode: ViewMode = activeMode === 'graph' ? 'list' : 'graph'
  views[inactiveMode].setVisible(false)
  views[activeMode].setVisible(true)
  if (state.renderedNeighbourhood.get(activeMode) !== neighbourhood) {
    views[activeMode].setData(neighbourhood, referenceGraph.pages)
    state.renderedNeighbourhood.set(activeMode, neighbourhood)
  }
  state.hoveredId = null
  views[activeMode].setHighlight(null, null)
}

function setHoveredPage(pageId: number | null): void {
  if (pageId === state.hoveredId || !state.neighbourhood) return
  state.hoveredId = pageId
  const highlight = pageId === null ? null : shortestPathHighlight(state.neighbourhood, pageId)
  views[state.settings.view].setHighlight(pageId, highlight)
}

async function openPage(pageId: number, inSidebar: boolean): Promise<void> {
  const page = state.referenceGraph?.pages.get(pageId)
  if (!page) return
  if (inSidebar && page.uuid) {
    logseq.Editor.openInRightSidebar(page.uuid)
  } else {
    logseq.App.pushState('page', { name: page.name })
  }
}

// ---------------------------------------------------------------- controls

function updateSettings(changes: Record<string, unknown>): void {
  // Triggers onSettingsChanged, which re-renders.
  logseq.updateSettings(changes)
}

function bindControls(): void {
  ui.hopsDecrease.addEventListener('click', () => updateSettings({ hops: Math.max(1, state.settings.hops - 1) }))
  ui.hopsIncrease.addEventListener('click', () => updateSettings({ hops: Math.min(5, state.settings.hops + 1) }))
  ui.graphModeButton.addEventListener('click', () => updateSettings({ view: 'graph' }))
  ui.listModeButton.addEventListener('click', () => updateSettings({ view: 'list' }))
  ui.journalsCheckbox.addEventListener('change', () =>
    updateSettings({ includeJournals: ui.journalsCheckbox.checked }),
  )
  ui.refreshButton.addEventListener('click', () => {
    state.dataVersion++
    state.renderedNeighbourhood.clear()
    void updateForOpenPage()
  })
}

function togglePanel(): void {
  updateSettings({ panelEnabled: !state.settings.panelEnabled })
}

const REFERENCE_CHANGE_DEBOUNCE_MS = 1500
let referencesChangedTimer: ReturnType<typeof setTimeout> | undefined
function onReferencesChanged(): void {
  clearTimeout(referencesChangedTimer)
  referencesChangedTimer = setTimeout(() => {
    state.dataVersion++
    // Only reload now if someone is looking; otherwise the next update will.
    if (state.panelShown) void updateForOpenPage()
  }, REFERENCE_CHANGE_DEBOUNCE_MS)
}

// ---------------------------------------------------------------- setup

async function applyTheme(): Promise<void> {
  await syncHostTheme()
  graphView.setPalette(readPalette())
}

async function main(): Promise<void> {
  logseq.useSettingsSchema(settingsSchema)
  state.settings = readSettings()

  const callbacks: ViewCallbacks = { onHover: setHoveredPage, onOpen: openPage }
  graphView = new GraphView(ui.graphContainer, callbacks, readPalette())
  views = { graph: graphView, list: new ListView(ui.listContainer, callbacks) }
  bindControls()
  await applyTheme()

  // A small floating panel in the top right, draggable and resizable. Once the
  // user moves or resizes it, Logseq remembers that layout instead.
  logseq.setMainUIInlineStyle({
    position: 'fixed',
    top: '56px',
    right: '20px',
    left: 'auto',
    width: '440px',
    height: '480px',
    borderRadius: '8px',
    overflow: 'hidden',
    border: '1px solid var(--ls-border-color, rgba(128,128,128,.3))',
    boxShadow: '0 8px 24px rgba(0,0,0,.18)',
  })
  logseq.setMainUIAttrs({ draggable: true, resizable: true })

  logseq.provideModel({ toggleNeighbourhoodPanel: togglePanel })
  logseq.App.registerUIItem('toolbar', {
    key: 'page-neighbourhood-toggle',
    template: `<a class="button" data-on-click="toggleNeighbourhoodPanel" title="Page neighbourhood"><i class="ti ti-hierarchy"></i></a>`,
  })
  logseq.App.registerCommandPalette(
    {
      key: 'toggle-page-neighbourhood',
      label: 'Toggle page neighbourhood panel',
      keybinding: { binding: 'mod+shift+u' },
    },
    togglePanel,
  )

  // The panel's own close button (×) hides the main UI: treat that as turning it off.
  logseq.on('ui:visible:changed', ({ visible }: { visible: boolean }) => {
    if (visible || state.isHidingPanel) return
    state.panelShown = false
    if (state.settings.panelEnabled) updateSettings({ panelEnabled: false })
  })

  logseq.onSettingsChanged(() => {
    const previous = state.settings
    const current = readSettings()
    state.settings = current
    const neighbourhoodChanged =
      previous.hops !== current.hops ||
      previous.includeJournals !== current.includeJournals ||
      previous.maxNodes !== current.maxNodes ||
      [...previous.excludedPageNames].join() !== [...current.excludedPageNames].join()
    if (neighbourhoodChanged) state.renderedNeighbourhood.clear()
    if (neighbourhoodChanged || previous.panelEnabled !== current.panelEnabled || !state.neighbourhood) {
      void updateForOpenPage()
    } else if (previous.view !== current.view) {
      render()
    }
  })

  logseq.App.onRouteChanged(() => void updateForOpenPage())
  logseq.App.onCurrentGraphChanged(() => {
    state.referenceGraph = null
    state.dataVersion++
    state.renderedNeighbourhood.clear()
    void updateForOpenPage()
  })
  logseq.DB.onChanged(({ txData }) => {
    if (mayAffectReferences(txData)) onReferencesChanged()
  })
  logseq.App.onThemeModeChanged(() => void applyTheme())
  logseq.App.onThemeChanged(() => void applyTheme())

  await updateForOpenPage()
}

logseq.ready(main).catch(console.error)
