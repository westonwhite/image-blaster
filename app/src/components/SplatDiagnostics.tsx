import { useEffect, useReducer, useState } from 'react'
import { diagnostics, type DiagnosticsSnapshot } from '../utils/diagnostics'

// On-screen diagnostics for the splat viewer. The device browser that
// reproduces the grey-screen bug cannot easily show a console, so the viewer
// reports its own state here: load phase, splat count, auto-frame result,
// camera position, GPU + WebGL capabilities, per-frame draw calls, and the
// first captured window/console error. Read this panel in a screenshot to
// tell a stuck decode (loading forever) from a loaded-but-invisible mesh
// (ready + sane box + no error) from a failed load (error + message).

function fmtVec(v: [number, number, number] | null): string {
  if (!v) return '—'
  return `(${v[0].toFixed(1)}, ${v[1].toFixed(1)}, ${v[2].toFixed(1)})`
}

function fmtCount(n?: number): string {
  if (n === undefined) return '—'
  return n.toLocaleString('en-US')
}

export function SplatDiagnostics() {
  const [, force] = useReducer((x: number) => x + 1, 0)
  const [collapsed, setCollapsed] = useState(false)
  const [snap, setSnap] = useState<DiagnosticsSnapshot>({ ...diagnostics })

  useEffect(() => {
    const id = window.setInterval(() => {
      setSnap({ ...diagnostics })
      force()
    }, 500)
    return () => window.clearInterval(id)
  }, [])

  return (
    <div className="fixed right-3 top-28 z-30 max-w-[86vw] sm:right-4">
      {collapsed ? (
        <button
          type="button"
          onClick={() => setCollapsed(false)}
          className="rounded bg-black/75 px-2 py-1 font-mono text-[11px] text-white/85 shadow-lg backdrop-blur-md"
        >
          diag: {snap.phase}
          {snap.numSplats !== undefined ? ` · ${fmtCount(snap.numSplats)} splats` : ''}
          {' · tap to expand'}
        </button>
      ) : (
        <div className="rounded-lg bg-black/75 px-2.5 py-2 font-mono text-[11px] leading-[1.5] text-white/85 shadow-lg backdrop-blur-md">
          <div className="flex items-center justify-between gap-3">
            <span className="font-bold text-white">splat diagnostics</span>
            <button
              type="button"
              onClick={() => setCollapsed(true)}
              className="rounded bg-white/10 px-1.5 py-0.5 text-white/70"
              aria-label="Hide diagnostics"
            >
              hide
            </button>
          </div>
          <div>file: {snap.fileName ?? '—'}</div>
          <div>
            load: {snap.phase}
            {snap.numSplats !== undefined ? ` · ${fmtCount(snap.numSplats)} splats` : ''}
            {snap.message ? ` · ${snap.message}` : ''}
          </div>
          <div>
            frame: {snap.framed ? 'yes' : `no (${snap.frameAttempts} tries)`}
            {snap.frameError ? ` · ${snap.frameError}` : ''}
          </div>
          <div>box: {snap.boxSize ? `${snap.boxSize.map((v) => v.toFixed(1)).join(' x ')} m` : '—'}</div>
          <div>cam: {fmtVec(snap.camera)}</div>
          <div>
            gpu: {snap.glRenderer}
          </div>
          <div>
            gl: {snap.glVersion} · floatRT: {snap.colorBufferFloat === null ? '?' : snap.colorBufferFloat ? 'yes' : 'NO'}
            {` · maxTex ${snap.maxTextureSize || '?'}`}
          </div>
          <div>
            draw: {snap.renderCalls} calls · {fmtCount(snap.renderTriangles)} tris · {snap.quality}
          </div>
          <div>
            view: {snap.worldRenderMode ?? '?'}
            {`/${snap.objectRenderMode ?? '?'}`}
            {` · splat ${snap.showSplat === null ? '?' : snap.showSplat ? 'shown' : 'HIDDEN'}`}
          </div>
          <div>
            spark: {snap.sparkVisible === null ? '?' : snap.sparkVisible ? 'visible' : 'HIDDEN'}
            {` · ${snap.sparkInScene === null ? '?' : snap.sparkInScene ? 'in scene' : 'NOT in scene'}`}
            {` · ${snap.sparkRendered === null ? '?' : snap.sparkRendered ? 'rendered' : 'NEVER RENDERED'}`}
          </div>
          <div>
            mesh: {snap.splatInScene === null ? '?' : snap.splatInScene ? 'in scene' : 'NOT in scene'}
            {` · ${snap.splatVisible === null ? '?' : snap.splatVisible ? 'visible' : 'HIDDEN'}`}
          </div>
          <div>
            sort: {snap.activeSplats === null ? '?' : `${fmtCount(snap.activeSplats)} active`}
            {` · inst ${snap.instanceCount === null ? '?' : fmtCount(snap.instanceCount)}`}
            {` · ord ${snap.orderingReady === null ? '?' : snap.orderingReady ? 'ready' : 'NO'}`}
            {` · busy ${snap.sortBusy === null ? '?' : snap.sortBusy ? 'YES' : 'no'}`}
            {` · ${snap.sortPhase}`}
            {snap.sortAttempts > 0 ? ` · tries ${snap.sortAttempts}` : ''}
            {snap.sortTimeouts > 0 ? ` · timeouts ${snap.sortTimeouts}` : ''}
            {snap.sortFallbackActive ? ' · FALLBACK unsorted' : ''}
            {snap.sortWorkerError ? ` · worker: ${snap.sortWorkerError}` : ''}
            {snap.sortLastError && !snap.sortWorkerError ? ` · ${snap.sortLastError}` : ''}
          </div>
          <div className="text-red-300">err: {snap.lastError ?? 'none'}</div>
        </div>
      )}
    </div>
  )
}
