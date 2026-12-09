// Shared, mutable diagnostics snapshot for the splat viewer.
//
// The device browser that reproduces the grey-screen bug cannot easily show
// a console, so the viewer reports its own state on screen (see
// SplatDiagnostics) and through window.__ibDebug (see WorldViewer). This
// module is the single place that state lives: WorldViewer writes load /
// frame results, the in-Canvas probe writes GL + camera + draw-call info,
// and the HUD reads it on an interval.

export type SplatPhase = 'idle' | 'loading' | 'ready' | 'error'

export interface DiagnosticsSnapshot {
  phase: SplatPhase
  message?: string
  numSplats?: number
  fileName?: string
  framed: boolean
  frameAttempts: number
  frameError?: string
  boxMin: [number, number, number] | null
  boxMax: [number, number, number] | null
  boxSize: [number, number, number] | null
  camera: [number, number, number] | null
  cameraAtFrame: [number, number, number] | null
  glRenderer: string
  glVersion: string
  maxTextureSize: number
  maxArrayLayers: number
  colorBufferFloat: boolean | null
  colorBufferHalfFloat: boolean | null
  renderCalls: number
  renderTriangles: number
  lastError: string | null
  quality: string
  splatVisible: boolean | null
  splatInScene: boolean | null
  // Spark sort/draw internals. The load phase only means the file decoded;
  // the splats only draw once the worker sort finishes and activeSplats is
  // set, so a grey screen with activeSplats 0 is a stuck sort, not a bad
  // file. These are what the next device check must report.
  activeSplats: number | null
  instanceCount: number | null
  orderingReady: boolean | null
  sortBusy: boolean | null
}

export const diagnostics: DiagnosticsSnapshot = {
  phase: 'idle',
  framed: false,
  frameAttempts: 0,
  boxMin: null,
  boxMax: null,
  boxSize: null,
  camera: null,
  cameraAtFrame: null,
  glRenderer: 'unknown',
  glVersion: 'unknown',
  maxTextureSize: 0,
  maxArrayLayers: 0,
  colorBufferFloat: null,
  colorBufferHalfFloat: null,
  renderCalls: 0,
  renderTriangles: 0,
  lastError: null,
  quality: 'unknown',
  splatVisible: null,
  splatInScene: null,
  activeSplats: null,
  instanceCount: null,
  orderingReady: null,
  sortBusy: null,
}

export function updateDiagnostics(patch: Partial<DiagnosticsSnapshot>): void {
  Object.assign(diagnostics, patch)
}

export function captureWindowError(message: string): void {
  if (!diagnostics.lastError) diagnostics.lastError = message
}
