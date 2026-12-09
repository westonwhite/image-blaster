// Tests for the sort watchdog (utils/sortWatchdog). The watchdog is the
// safety net for Spark's async sort pipeline, which can hang silently on
// some mobile GPUs: it times out a stuck sort, retries, and finally falls
// back to an unsorted identity ordering so the splats draw at all.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  buildIdentityOrdering,
  orderingRowsFor,
  installSortWatchdog,
  NO_SPLAT,
  ORDERING_ROW_INDICES,
  type SortableSpark,
} from './sortWatchdog'
import { diagnostics } from './diagnostics'

function makeSpark(): SortableSpark & {
  disposed: boolean
  workerErrors: ((event: unknown) => void)[]
} {
  const listeners: ((event: unknown) => void)[] = []
  const worker = {
    worker: {
      addEventListener: (_type: string, fn: (event: unknown) => void) => {
        listeners.push(fn)
      },
    } as unknown as Worker,
    dispose: vi.fn(),
  }
  return {
    activeSplats: 0,
    orderingTexture: null,
    maxSplats: 0,
    sorting: false,
    sortDirty: false,
    sortWorker: worker,
    disposed: false,
    workerErrors: listeners,
  }
}

describe('orderingRowsFor', () => {
  it('covers 0, exact-row, and overflow counts', () => {
    expect(orderingRowsFor(0)).toBe(1)
    expect(orderingRowsFor(1)).toBe(1)
    expect(orderingRowsFor(ORDERING_ROW_INDICES)).toBe(1)
    expect(orderingRowsFor(ORDERING_ROW_INDICES + 1)).toBe(2)
    expect(orderingRowsFor(981908)).toBe(60)
  })
})

describe('buildIdentityOrdering', () => {
  it('maps instance i to splat i and fills the tail with NO_SPLAT', () => {
    const ordering = buildIdentityOrdering(5)
    expect(ordering.length).toBe(ORDERING_ROW_INDICES)
    expect(Array.from(ordering.slice(0, 5))).toEqual([0, 1, 2, 3, 4])
    expect(ordering[5]).toBe(NO_SPLAT)
    expect(ordering[ORDERING_ROW_INDICES - 1]).toBe(NO_SPLAT)
  })

  it('covers the full snow-street size', () => {
    const ordering = buildIdentityOrdering(981908)
    expect(ordering.length).toBe(60 * ORDERING_ROW_INDICES)
    expect(ordering[981907]).toBe(981907)
    expect(ordering[981908]).toBe(NO_SPLAT)
  })

  it('is all NO_SPLAT for zero splats', () => {
    const ordering = buildIdentityOrdering(0)
    expect(ordering.length).toBe(ORDERING_ROW_INDICES)
    expect(ordering[0]).toBe(NO_SPLAT)
  })
})

describe('installSortWatchdog', () => {
  beforeEach(() => {
    // Fake performance.now too: the watchdog measures elapsed time with it,
    // and vitest's default fake timers do not mock it.
    vi.useFakeTimers({
      toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date', 'performance'],
    })
    // Reset the shared diagnostics between cases.
    diagnostics.sortPhase = 'idle'
    diagnostics.sortFallbackActive = false
    diagnostics.sortAttempts = 0
    diagnostics.sortTimeouts = 0
    diagnostics.sortLastError = null
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('reports done and stops when a sort completes quickly', () => {
    const spark = makeSpark()
    const handle = installSortWatchdog(spark, 780, {
      stallMs: 8000,
      fallbackDeadlineMs: 20000,
      pollMs: 500,
    })
    spark.sorting = true
    vi.advanceTimersByTime(500)
    expect(diagnostics.sortPhase).toBe('sorting')
    // The sort completes: activeSplats rises and an ordering texture appears.
    spark.sorting = false
    spark.activeSplats = 780
    spark.orderingTexture = {} as never
    vi.advanceTimersByTime(500)
    expect(diagnostics.sortPhase).toBe('done')
    expect(diagnostics.sortFallbackActive).toBe(false)
    expect(diagnostics.sortElapsedMs).not.toBeNull()
    handle.dispose()
  })

  it('resets a stalled sort and falls back after max stall resets', () => {
    const spark = makeSpark()
    const handle = installSortWatchdog(spark, 780, {
      stallMs: 8000,
      fallbackDeadlineMs: 60000,
      maxStallResets: 2,
      pollMs: 500,
    })
    // Sort starts and never finishes.
    spark.sorting = true
    vi.advanceTimersByTime(8500)
    expect(spark.sorting).toBe(false)
    expect(spark.sortDirty).toBe(true)
    expect(spark.sortWorker).toBeNull()
    expect(diagnostics.sortTimeouts).toBe(1)
    // The retry stalls again.
    spark.sorting = true
    vi.advanceTimersByTime(8500)
    expect(diagnostics.sortTimeouts).toBe(2)
    // Max resets reached: the unsorted fallback applies.
    expect(diagnostics.sortFallbackActive).toBe(true)
    expect(diagnostics.sortPhase).toBe('fallback')
    expect(spark.activeSplats).toBe(780)
    expect(spark.orderingTexture).not.toBeNull()
    handle.dispose()
  })

  it('falls back when a sort never starts', () => {
    const spark = makeSpark()
    spark.sortWorker = null
    const handle = installSortWatchdog(spark, 780, {
      stallMs: 8000,
      startDeadlineMs: 8000,
      fallbackDeadlineMs: 20000,
      pollMs: 500,
    })
    vi.advanceTimersByTime(9000)
    expect(diagnostics.sortPhase).toBe('never-started')
    vi.advanceTimersByTime(12000)
    expect(diagnostics.sortFallbackActive).toBe(true)
    expect(spark.activeSplats).toBe(780)
    expect(spark.orderingTexture).not.toBeNull()
    handle.dispose()
  })

  it('falls back when a sort is queued but updateInternal never runs it', () => {
    const spark = makeSpark()
    spark.sortWorker = null
    spark.sortDirty = true
    const handle = installSortWatchdog(spark, 780, {
      stallMs: 8000,
      fallbackDeadlineMs: 20000,
      pollMs: 500,
    })
    // sortDirty stays true and sorting never becomes true.
    vi.advanceTimersByTime(21000)
    expect(diagnostics.sortFallbackActive).toBe(true)
    expect(spark.activeSplats).toBe(780)
    handle.dispose()
  })

  it('does nothing once a sort already succeeded', () => {
    const spark = makeSpark()
    spark.activeSplats = 780
    spark.orderingTexture = {} as never
    const handle = installSortWatchdog(spark, 780, {
      fallbackDeadlineMs: 20000,
      pollMs: 500,
    })
    vi.advanceTimersByTime(25000)
    expect(diagnostics.sortPhase).toBe('done')
    expect(diagnostics.sortFallbackActive).toBe(false)
    handle.dispose()
  })

  it('records a worker error when the sort worker fails to start', () => {
    const spark = makeSpark()
    const handle = installSortWatchdog(spark, 780, { pollMs: 500 })
    vi.advanceTimersByTime(500)
    const errorEvent = { message: 'Script error.' }
    for (const fn of spark.workerErrors) fn(errorEvent)
    expect(diagnostics.sortWorkerError).toBe('Script error.')
    handle.dispose()
  })
})
