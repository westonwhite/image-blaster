// Sort watchdog for the Spark splat renderer.
//
// Spark sorts splats asynchronously: each frame it renders depth into a
// target, reads it back on the GPU (readbackDepth), then sorts the indices
// in a WASM worker (sortSplats32). The splats only draw once that pipeline
// finishes (activeSplats > 0 + an ordering texture). On some mobile GPUs
// the pipeline hangs silently — no error surfaces anywhere (a worker WASM
// init failure is only a console.error inside the worker; a stuck GPU
// readback never resolves its promise; driveSort has no timeout and no
// try/finally, so `sorting` stays true forever). The viewer then shows a
// grey screen with load "ready", activeSplats 0, no error.
//
// This module watches a SparkRenderer instance from the app side (no
// library patching) and does two things:
//
//   1. It times out a stuck sort: if `sorting` stays true longer than
//      STALL_MS it disposes the worker (which rejects the pending sort
//      call), resets the sort flags so the next frame retries, and counts
//      the stall. It also notices when a sort was never even queued
//      (sorting false, sortDirty false) for longer than START_DEADLINE_MS.
//   2. If no sort has produced a drawn ordering within FALLBACK_DEADLINE_MS
//      (or after MAX_STALL_RESETS stalls), it falls back to an unsorted
//      identity ordering: every splat draws in file order. Unsorted splats
//      look imperfect (wrong occlusion for transparent ones) but visible —
//      far better than grey. If a real sort later completes it replaces the
//      identity texture, so the fallback self-heals.
//
// The watchdog also records the sort phase in the diagnostics snapshot so
// the next device check can tell a stuck readback from a dead worker from
// a sort that never started. A stalled sort and a never-started sort look
// identical on the old HUD (0 active, ord NO, err none); the phase,
// attempts, and worker-error fields separate them.

import * as THREE from 'three'
import { updateDiagnostics, type SortPhase } from './diagnostics'

// Spark's ordering texture layout (see SparkRenderer.driveSort): 4096 wide,
// RGBA32UI, 4 indices per texel, 16384 indices per row. The vertex shader
// reads instance i as texel ((i >> 2) & 4095, i >> 14), component (i & 3),
// so the flat Uint32Array index of instance i is exactly i.
export const ORDERING_TEXTURE_WIDTH = 4096
export const ORDERING_ROW_INDICES = 16384
export const NO_SPLAT = 0xffffffff

export function orderingRowsFor(numSplats: number): number {
  return Math.max(1, Math.ceil(Math.max(0, numSplats) / ORDERING_ROW_INDICES))
}

/** Identity ordering: instance i draws splat i; entries past numSplats
 *  are NO_SPLAT so the shader discards them. */
export function buildIdentityOrdering(numSplats: number): Uint32Array {
  const rows = orderingRowsFor(numSplats)
  const ordering = new Uint32Array(rows * ORDERING_ROW_INDICES)
  for (let i = 0; i < numSplats; i++) ordering[i] = i
  ordering.fill(NO_SPLAT, numSplats)
  return ordering
}

// The SparkRenderer fields the watchdog reads/writes. They are public on
// the Spark type; driveSort/readbackDepth are private there, which is why
// this watches state instead of wrapping the sort itself.
export interface SortableSpark {
  activeSplats: number
  orderingTexture: THREE.DataTexture | null
  maxSplats: number
  sorting: boolean
  sortDirty: boolean
  sortWorker: { worker: Worker; dispose(): void } | null
}

export interface SortWatchdogOptions {
  /** How long `sorting` may stay true before the sort is reset. */
  stallMs?: number
  /** How long after install with no sort activity before the sort counts
   *  as never-started. */
  startDeadlineMs?: number
  /** How long after install with no drawn ordering before the unsorted
   *  fallback is applied (only while no sort is currently running). */
  fallbackDeadlineMs?: number
  /** Stalled sorts tolerated before the fallback is applied. */
  maxStallResets?: number
  /** Poll interval for the state checks. */
  pollMs?: number
}

export const SORT_STALL_MS = 8000
export const SORT_START_DEADLINE_MS = 8000
export const SORT_FALLBACK_DEADLINE_MS = 20000
export const SORT_MAX_STALL_RESETS = 3
export const SORT_POLL_MS = 500

export interface SortWatchdogHandle {
  /** Apply the unsorted fallback now (used by the __ibDebug hook so a
   *  headless check can prove the fallback renders). */
  applyFallback: () => boolean
  dispose: () => void
}

// The most recently installed watchdog's fallback applier, so the debug
// hook can force it without holding a reference to the Spark instance.
let activeFallbackApplier: (() => boolean) | null = null

export function runActiveFallbackApplier(): boolean {
  return activeFallbackApplier ? activeFallbackApplier() : false
}

function buildIdentityOrderingTexture(numSplats: number): THREE.DataTexture {
  const rows = orderingRowsFor(numSplats)
  const texture = new THREE.DataTexture(
    buildIdentityOrdering(numSplats),
    ORDERING_TEXTURE_WIDTH,
    rows,
    THREE.RGBAIntegerFormat,
    THREE.UnsignedIntType,
  )
  texture.internalFormat = 'RGBA32UI'
  texture.needsUpdate = true
  return texture
}

export function installSortWatchdog(
  spark: SortableSpark,
  numSplats: number,
  options: SortWatchdogOptions = {},
): SortWatchdogHandle {
  const stallMs = options.stallMs ?? SORT_STALL_MS
  const startDeadlineMs = options.startDeadlineMs ?? SORT_START_DEADLINE_MS
  const fallbackDeadlineMs = options.fallbackDeadlineMs ?? SORT_FALLBACK_DEADLINE_MS
  const maxStallResets = options.maxStallResets ?? SORT_MAX_STALL_RESETS
  const pollMs = options.pollMs ?? SORT_POLL_MS

  const installedAt = performance.now()
  let phase: SortPhase = 'waiting'
  let attempts = 0
  let timeouts = 0
  let lastError: string | null = null
  let fallbackActive = false
  let workerError: string | null = null
  let sortElapsedMs: number | null = null
  let sortingSince: number | null = null
  let disposed = false
  let lastWorker: unknown = null
  let fallbackTexture: THREE.DataTexture | null = null

  const report = () => {
    updateDiagnostics({
      sortPhase: phase,
      sortAttempts: attempts,
      sortTimeouts: timeouts,
      sortLastError: lastError,
      sortFallbackActive: fallbackActive,
      sortWorkerError: workerError,
      sortElapsedMs,
    })
  }

  const applyFallback = (): boolean => {
    if (numSplats <= 0 || fallbackActive) return false
    const texture = buildIdentityOrderingTexture(numSplats)
    const previous = spark.orderingTexture
    spark.orderingTexture = texture
    if (previous && previous !== texture) previous.dispose()
    fallbackTexture = texture
    spark.activeSplats = numSplats
    spark.maxSplats = Math.max(spark.maxSplats, orderingRowsFor(numSplats) * ORDERING_ROW_INDICES)
    spark.sortDirty = false
    fallbackActive = true
    phase = 'fallback'
    report()
    return true
  }

  activeFallbackApplier = applyFallback

  const resetStalledSort = () => {
    timeouts += 1
    attempts += 1
    if (spark.sortWorker) {
      try {
        spark.sortWorker.dispose()
      } catch {
        // Disposing a dead worker must never break the watchdog.
      }
      spark.sortWorker = null
    }
    spark.sorting = false
    spark.sortDirty = true
    sortingSince = null
    phase = 'stalled'
    lastError = `sort stalled over ${stallMs}ms (reset ${timeouts})`
    report()
  }

  const tick = () => {
    if (disposed) return
    const now = performance.now()

    // Attach a worker error listener the first time a sort worker appears
    // (and again if it is recreated). A worker that fails to start fires
    // 'error' on the Worker object and Spark never surfaces it — this is
    // the only place it becomes visible.
    const worker = spark.sortWorker
    if (worker && worker !== lastWorker) {
      lastWorker = worker
      try {
        worker.worker.addEventListener('error', (event) => {
          const message = (event as { message?: unknown } | null)?.message
          workerError = typeof message === 'string' && message ? message : 'sort worker error'
          lastError = workerError
          report()
        })
      } catch {
        // Some Worker shims have no addEventListener; ignore.
      }
    }

    // A real sort produced a drawn ordering. If it replaced the fallback
    // texture, the fallback has self-healed into a sorted render.
    if (spark.activeSplats > 0 && spark.orderingTexture) {
      if (!fallbackActive || spark.orderingTexture !== fallbackTexture) {
        phase = 'done'
        sortElapsedMs = now - installedAt
        report()
        return
      }
    }

    if (fallbackActive) return

    if (spark.sorting) {
      phase = 'sorting'
      if (sortingSince === null) {
        sortingSince = now
      } else if (now - sortingSince >= stallMs) {
        resetStalledSort()
        if (timeouts >= maxStallResets) applyFallback()
      }
    } else {
      sortingSince = null
      if (spark.sortDirty) {
        phase = 'waiting'
      } else if (now - installedAt >= startDeadlineMs) {
        phase = 'never-started'
      } else {
        phase = 'waiting'
      }
      // No sort is running and nothing has drawn: the sort path is dead
      // (never queued, or queued but updateInternal never runs it). Fall
      // back to unsorted rendering instead of staying grey forever.
      if (now - installedAt >= fallbackDeadlineMs) {
        attempts += 1
        applyFallback()
      }
    }
    report()
  }

  const intervalId = setInterval(tick, pollMs)
  tick()
  report()

  return {
    applyFallback,
    dispose: () => {
      disposed = true
      clearInterval(intervalId)
      if (activeFallbackApplier === applyFallback) activeFallbackApplier = null
    },
  }
}
