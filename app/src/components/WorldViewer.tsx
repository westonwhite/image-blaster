import { Component, Suspense, useCallback, useRef, useEffect, useState, type ReactNode } from 'react'
import * as THREE from 'three'
import { Tooltip } from '@radix-ui/themes'
import { ArrowsClockwiseIcon, CaretDownIcon, CaretUpIcon } from '@phosphor-icons/react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Physics } from '@react-three/rapier'
import type { SplatMesh } from '@sparkjsdev/spark'
import { SplatRenderer } from '../modules/splat/SplatRenderer'
import { SplatDiagnostics } from './SplatDiagnostics'
import { captureWindowError, diagnostics, updateDiagnostics } from '../utils/diagnostics'
import { runActiveFallbackApplier } from '../utils/sortWatchdog'
import { EnvironmentMap } from '../modules/environment/EnvironmentMap'
import { WorldCollider } from '../modules/collider/WorldCollider'
import { GroundPlane } from '../modules/collider/GroundPlane'
import { CharacterController, type CharacterControllerHandle } from '../modules/character/CharacterController'
import { FlyController, type FlyControllerHandle } from '../modules/character/FlyController'
import { ButterflyScene } from '../modules/butterfly/ButterflyScene'
import { ObjectGrid } from '../modules/scene/ObjectGrid'
import { PlacementEditorOverlay, PlacementEditorScene, usePlacementEditor } from '../modules/scene/PlacementEditor'
import { OriginHelper } from '../modules/scene/OriginHelper'
import { AudioManager } from '../modules/audio/AudioManager'
import { PostProcessing } from '../modules/postprocessing/PostProcessing'
import { DEFAULT_SHADOW_CATCHER_COLOR, DEFAULT_SHADOW_CATCHER_OPACITY, shadowCatcherColor, shadowCatcherOpacity } from '../modules/scene/shadows'
import { getSplatUrl, isLocalWorldAssetUrl } from '../utils/worldLoader'
import { assetUrl } from '../utils/assetUrl'
import { useDebugStore } from '../store/debug'
import { WorldRenderMode, ObjectRenderMode, ViewerQuality, type LocalSplatFile, type Vec3Tuple, type World, type WorldHoverPreview, type WorldObjectAsset, type WorldSceneProject } from '../types/world'
import { AppButton } from './AppButton'
import { chrome } from './AppChrome'

type CharHandle = CharacterControllerHandle | FlyControllerHandle
const DEFAULT_ENVIRONMENT_URL = assetUrl('/hdri.jpg')
const DEFAULT_WORLD_SEMANTICS = {
  metric_scale_factor: 1,
  ground_plane_offset: 0,
  flip_y: true,
}

function sunPositionFromRotation(rotation: Vec3Tuple): Vec3Tuple {
  let x = 0
  let y = 10
  let z = 0
  const [rx, ry, rz] = rotation
  const cx = Math.cos(rx)
  const sx = Math.sin(rx)
  const cy = Math.cos(ry)
  const sy = Math.sin(ry)
  const cz = Math.cos(rz)
  const sz = Math.sin(rz)

  ;[y, z] = [y * cx - z * sx, y * sx + z * cx]
  ;[x, z] = [x * cy + z * sy, -x * sy + z * cy]
  ;[x, y] = [x * cz - y * sz, x * sz + y * cz]

  return [x, y, z]
}

interface OptionalAssetBoundaryProps {
  label: string
  resetKey: string
  fallback?: ReactNode
  children: ReactNode
}

interface OptionalAssetBoundaryState {
  hasError: boolean
}

class OptionalAssetBoundary extends Component<OptionalAssetBoundaryProps, OptionalAssetBoundaryState> {
  state: OptionalAssetBoundaryState = { hasError: false }

  static getDerivedStateFromError(): OptionalAssetBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: unknown) {
    console.warn(`Skipping optional world asset "${this.props.label}" because it failed to load.`, error)
  }

  componentDidUpdate(prevProps: OptionalAssetBoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.hasError) {
      this.setState({ hasError: false })
    }
  }

  render() {
    if (this.state.hasError) return this.props.fallback ?? null
    return this.props.children
  }
}

function GrayEnvironmentFallback() {
  return (
    <>
      <color attach="background" args={['#6b7280']} />
      <ambientLight color="#ffffff" intensity={0.9} />
    </>
  )
}

function DefaultEnvironment({ intensity }: { intensity: number }) {
  return (
    <OptionalAssetBoundary label={DEFAULT_ENVIRONMENT_URL} resetKey={DEFAULT_ENVIRONMENT_URL} fallback={<GrayEnvironmentFallback />}>
      <Suspense fallback={null}>
        <EnvironmentMap panoUrl={DEFAULT_ENVIRONMENT_URL} intensity={intensity} />
      </Suspense>
    </OptionalAssetBoundary>
  )
}

// In-Canvas probe: reports GL capabilities, camera position, and per-frame
// draw calls into the shared diagnostics snapshot (see utils/diagnostics).
// The device browser that reproduces the grey-screen bug cannot show a
// console, so this is how the next device check learns whether the splat
// even loads, what GPU it runs on, and whether anything is drawn at all.
function DiagnosticsProbe() {
  const gl = useThree((s) => s.gl)
  const camera = useThree((s) => s.camera)

  useEffect(() => {
    try {
      const ctx = gl.getContext() as WebGL2RenderingContext
      const dbg = ctx.getExtension('WEBGL_debug_renderer_info')
      const p = camera.position
      updateDiagnostics({
        glRenderer: dbg
          ? String(ctx.getParameter(dbg.UNMASKED_RENDERER_WEBGL))
          : String(ctx.getParameter(ctx.RENDERER)),
        glVersion: String(ctx.getParameter(ctx.VERSION)),
        maxTextureSize: ctx.getParameter(ctx.MAX_TEXTURE_SIZE) as number,
        maxArrayLayers: ctx.getParameter(ctx.MAX_ARRAY_TEXTURE_LAYERS) as number,
        colorBufferFloat: Boolean(ctx.getExtension('EXT_color_buffer_float')),
        colorBufferHalfFloat: Boolean(ctx.getExtension('EXT_color_buffer_half_float')),
        camera: [p.x, p.y, p.z],
      })
    } catch {
      // Diagnostics must never break the viewer.
    }
  }, [gl, camera])

  useEffect(() => {
    // three.js resets info.render at the start of every renderer.render()
    // call when info.autoReset is true. With the EffectComposer active
    // (High quality) a frame is several renderer.render() calls, so the
    // counters left over after the frame are only the final fullscreen
    // triangle pass: 1 call, 1 triangle, no matter how many splats drew.
    // That made the HUD's draw line meaningless at High quality (it read
    // 1 call / 1 tri on the device while the splats' fate was unknown).
    // Disable the per-call reset and reset once per frame instead, so the
    // counters accumulate across the composer's passes and report the whole
    // frame. info.reset() does not touch render.frame, which Spark uses to
    // detect a new frame, so its sort scheduling is unaffected.
    gl.info.autoReset = false
  }, [gl])

  // Reset the counters once per displayed frame, after the sampler below
  // has read the previous frame's totals and before anything renders
  // (negative priorities run before the composer's priority-1 render and
  // before R3F's default render). Ordering matters: reset first and the
  // sampler reads zeros forever; sample first and it reads the completed
  // frame's totals.
  useFrame(() => {
    gl.info.reset()
  }, -50)

  // Sample every frame: under a slow software renderer only a few frames
  // may render between polls, and a throttled sample can go stale on a
  // pre-load frame (e.g. showing 12 tris from the empty environment).
  // The cost is one small object write per frame. Priority -100 runs
  // before the -50 reset, so this reads the previous completed frame.
  useFrame(() => {
    const p = camera.position
    updateDiagnostics({
      camera: [p.x, p.y, p.z],
      renderCalls: gl.info.render.calls,
      renderTriangles: gl.info.render.triangles,
    })
  }, -100)

  return null
}

interface Props {
  world?: World
  slug: string
  /** Splat file opened on this device; loaded from bytes, never from a URL. */
  localSplatFile?: LocalSplatFile
  sourceImageUrl?: string
  hoveredWorldPreview?: WorldHoverPreview | null
  objectAssets: WorldObjectAsset[]
  allObjectAssets: WorldObjectAsset[]
  worldSfxUrls: string[]
  sceneProject?: WorldSceneProject
  sceneProjectReady?: boolean
  hoveredObjectAssetId?: string | null
  hoveredObjectInstanceId?: string | null
  editing?: boolean
  uiVisible?: boolean
  onObjectHover?: (asset: WorldObjectAsset, hovering: boolean, instanceId?: string) => void
  onSceneProjectSaved?: (project: WorldSceneProject) => void
  onRefreshWorlds?: () => void
  refreshingWorlds?: boolean
}

export function WorldViewer({
  world: desiredWorld,
  slug: desiredSlug,
  localSplatFile,
  sourceImageUrl,
  hoveredWorldPreview,
  objectAssets: desiredObjectAssets,
  allObjectAssets,
  worldSfxUrls,
  sceneProject,
  sceneProjectReady = true,
  hoveredObjectAssetId,
  hoveredObjectInstanceId,
  editing = false,
  uiVisible = true,
  onObjectHover,
  onSceneProjectSaved,
  onRefreshWorlds,
  refreshingWorlds = false,
}: Props) {
  const charRef = useRef<CharHandle>(null)
  const splatMeshRef = useRef<SplatMesh | null>(null)
  const frameRetryRef = useRef<number | null>(null)
  const clearFrameRetry = useCallback(() => {
    if (frameRetryRef.current !== null) {
      window.clearInterval(frameRetryRef.current)
      frameRetryRef.current = null
    }
  }, [])
  useEffect(() => () => clearFrameRetry(), [clearFrameRetry])
  const [splatStatus, setSplatStatus] = useState<{
    phase: 'idle' | 'loading' | 'ready' | 'error'
    message?: string
    numSplats?: number
  }>({ phase: 'idle' })
  const worldRenderMode = useDebugStore((s) => s.worldRenderMode)
  const objectRenderMode = useDebugStore((s) => s.objectRenderMode)
  const viewerQuality = useDebugStore((s) => s.viewerQuality)
  const controllerMode = useDebugStore((s) => s.controllerMode)
  const butterfliesEnabled = useDebugStore((s) => s.butterfliesEnabled)
  const controllerResetToken = useDebugStore((s) => s.controllerResetToken)
  const environmentIntensity = useDebugStore((s) => s.environmentIntensity)
  const sunIntensity = useDebugStore((s) => s.sunIntensity)
  const sunColor = useDebugStore((s) => s.sunColor)
  const [sourceThumbnailCollapsed, setSourceThumbnailCollapsed] = useState(false)
  const colliderUrl = isLocalWorldAssetUrl(desiredWorld?.assets.mesh.collider_mesh_url)
    ? (desiredWorld?.assets.mesh.collider_mesh_url ?? '')
    : ''
  const panoUrl = isLocalWorldAssetUrl(desiredWorld?.assets.imagery.pano_url)
    ? (desiredWorld?.assets.imagery.pano_url ?? '')
    : ''

  useEffect(() => {
    charRef.current?.reset()
  }, [desiredSlug])

  useEffect(() => {
    if (controllerResetToken > 0) charRef.current?.reset()
  }, [controllerResetToken])

  const splatUrl = desiredWorld ? getSplatUrl(desiredWorld) : ''
  const hasSplat = Boolean(splatUrl || localSplatFile)
  const splatKey = `${desiredSlug}:${localSplatFile?.fileName ?? splatUrl}`

  // Reset the load status whenever the world (or its file) changes, so a
  // failed or finished load from the previous world never leaks across.
  useEffect(() => {
    clearFrameRetry()
    splatMeshRef.current = null
    setSplatStatus(hasSplat ? { phase: 'loading' } : { phase: 'idle' })
    updateDiagnostics({
      phase: hasSplat ? 'loading' : 'idle',
      message: undefined,
      numSplats: undefined,
      fileName: localSplatFile?.fileName,
      framed: false,
      frameAttempts: 0,
      frameError: undefined,
      boxMin: null,
      boxMax: null,
      boxSize: null,
      cameraAtFrame: null,
      splatVisible: null,
      splatInScene: null,
    })
  }, [splatKey, hasSplat, clearFrameRetry, localSplatFile?.fileName])

  // Expose the diagnostics snapshot for headless checks, and capture the
  // first window / console error so a silent shader or worker failure shows
  // up on screen instead of vanishing.
  useEffect(() => {
    ;(window as unknown as { __ibDebug?: unknown }).__ibDebug = {
      snapshot: () => ({ ...diagnostics }),
      // Force the sort watchdog's unsorted fallback now, so a headless
      // check can prove the fallback renders even when the real sort
      // never completes. Returns false when no watchdog is installed.
      forceUnsortedFallback: () => runActiveFallbackApplier(),
    }
    const onError = (event: ErrorEvent) => {
      captureWindowError(`${event.message} @ ${event.filename}:${event.lineno}`)
    }
    window.addEventListener('error', onError)
    // Spark's sort/update runs async from onBeforeRender without a catch,
    // so a failure there surfaces as an unhandled promise rejection, NOT a
    // window error. Without this listener a stuck sort is invisible.
    const onUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason instanceof Error ? event.reason.message : String(event.reason)
      // "Worker terminate" is the sort watchdog's own doing: resetting a
      // stalled sort disposes the worker, which rejects the in-flight sort
      // call. It is the recovery working, not a failure — showing it on
      // the err line would look like the sort broke when it was rescued.
      // Nothing else in the app disposes the sort worker mid-sort.
      if (reason.includes('Worker terminate')) return
      captureWindowError(`unhandled rejection: ${reason}`)
    }
    window.addEventListener('unhandledrejection', onUnhandledRejection)
    const origConsoleError = console.error
    console.error = (...args: unknown[]) => {
      try {
        const text = args
          .map((a) => (a instanceof Error ? a.message : String(a)))
          .join(' ')
          .slice(0, 300)
        captureWindowError(text)
      } catch {
        // Diagnostics must never break the viewer.
      }
      origConsoleError(...args)
    }
    // three.js reports several GPU problems (shader warnings, incomplete
    // framebuffers) via console.warn, which the error hook above misses.
    // Skip Spark's benign WASM-init deprecation warning or the err line
    // would permanently show a non-problem on every load.
    const origConsoleWarn = console.warn
    console.warn = (...args: unknown[]) => {
      try {
        const text = args
          .map((a) => (a instanceof Error ? a.message : String(a)))
          .join(' ')
          .slice(0, 300)
        if (!text.includes('deprecated parameters for the initialization function')) {
          captureWindowError(`warn: ${text}`)
        }
      } catch {
        // Diagnostics must never break the viewer.
      }
      origConsoleWarn(...args)
    }
    return () => {
      window.removeEventListener('error', onError)
      window.removeEventListener('unhandledrejection', onUnhandledRejection)
      console.error = origConsoleError
      console.warn = origConsoleWarn
    }
  }, [])

  useEffect(() => {
    updateDiagnostics({ quality: viewerQuality })
  }, [viewerQuality])

  // Spark's getBoundingBox() is poisoned by non-finite splat centers: a
  // single NaN center (snow-street.spz's last splat is one) turns the whole
  // box NaN, which used to park the camera at NaN and blank the scene.
  // Compute the bounds ourselves from the splat centers, skipping any that
  // are not finite. Samples every 16th splat, which frames the scene well
  // without decoding all ~1M splats' full attributes.
  const computeSplatBounds = useCallback((mesh: SplatMesh): THREE.Box3 | null => {
    const min = new THREE.Vector3(Infinity, Infinity, Infinity)
    const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity)
    let finiteCount = 0
    try {
      mesh.forEachSplat((index, center) => {
        if (index % 16 !== 0) return
        if (!Number.isFinite(center.x) || !Number.isFinite(center.y) || !Number.isFinite(center.z)) return
        finiteCount += 1
        min.min(center)
        max.max(center)
      })
    } catch {
      return null
    }
    if (finiteCount === 0) return null
    return new THREE.Box3(min, max)
  }, [])

  // Frame the camera on a splat mesh's bounding box. Returns the box when it
  // is usable, null when it is not yet (empty, infinite, or degenerate) so
  // the caller can retry instead of moving the camera to NaN.
  const tryFrameSplat = useCallback((mesh: SplatMesh): THREE.Box3 | null => {
    const box = computeSplatBounds(mesh)
    if (!box) return null
    charRef.current?.frameBox(box)
    return box
  }, [computeSplatBounds])

  const recordFramedBox = useCallback((box: THREE.Box3, attempts: number) => {
    const size = box.getSize(new THREE.Vector3())
    updateDiagnostics({
      framed: true,
      frameAttempts: attempts,
      boxMin: [box.min.x, box.min.y, box.min.z],
      boxMax: [box.max.x, box.max.y, box.max.z],
      boxSize: [size.x, size.y, size.z],
      cameraAtFrame: diagnostics.camera,
    })
  }, [])

  const handleSplatLoaded = useCallback((mesh: SplatMesh, numSplats: number) => {
    setSplatStatus({ phase: 'ready', numSplats })
    updateDiagnostics({
      phase: 'ready',
      numSplats,
      fileName: localSplatFile?.fileName,
      splatVisible: mesh.visible,
      splatInScene: mesh.parent !== null,
    })
    // A bare .spz has no scene file, so its coordinate frame is unknown:
    // move the camera to actually look at it instead of hoping the spawn
    // point happens to be inside the scene.
    if (!localSplatFile) return
    splatMeshRef.current = mesh
    const box = tryFrameSplat(mesh)
    if (box) {
      recordFramedBox(box, 1)
      return
    }
    // The bounds may not be computable right after load (no finite centers
    // readable yet). Retry briefly; a still-invalid box leaves the spawn
    // view rather than parking the camera at NaN and blanking the scene.
    clearFrameRetry()
    let attempts = 0
    frameRetryRef.current = window.setInterval(() => {
      attempts += 1
      const retryBox = splatMeshRef.current ? tryFrameSplat(splatMeshRef.current) : null
      if (retryBox) {
        recordFramedBox(retryBox, attempts + 1)
        clearFrameRetry()
      } else if (attempts >= 20) {
        updateDiagnostics({
          frameAttempts: attempts + 1,
          frameError: 'bounding box never became valid',
        })
        console.warn('[ib] could not frame local splat: bounding box never became valid')
        clearFrameRetry()
      } else {
        updateDiagnostics({ frameAttempts: attempts + 1 })
      }
    }, 500)
  }, [localSplatFile, tryFrameSplat, recordFramedBox, clearFrameRetry])

  const handleSplatError = useCallback((error: Error) => {
    setSplatStatus({ phase: 'error', message: error.message || 'Unknown load error' })
    updateDiagnostics({ phase: 'error', message: error.message || 'Unknown load error' })
  }, [])
  const { ground_plane_offset, flip_y, metric_scale_factor } = desiredWorld?.assets.splats.semantics_metadata ?? DEFAULT_WORLD_SEMANTICS
  const flipY = flip_y ?? true
  const baseMetricScaleFactor = metric_scale_factor ?? 1
  const baseGroundPlaneOffset = ground_plane_offset ?? 0
  const isHighQuality = viewerQuality === ViewerQuality.High
  const showScene = worldRenderMode !== WorldRenderMode.ObjectOnly
  const showSplat = showScene && objectRenderMode === ObjectRenderMode.Lit
  // A file the user just opened on this device must never be hidden by a
  // persisted debug render mode. showSplat hides the SparkRenderer mesh
  // whenever objectRenderMode is not Lit, and a hidden mesh never runs
  // onBeforeRender — so its sort never starts, activeSplats stays 0, and
  // the viewport stays grey with no error. The persisted mode still
  // applies to built-in worlds; a local file always shows.
  const showLocalSplat = showSplat || Boolean(localSplatFile)
  // Report the render-mode / visibility state so the HUD can tell a
  // hidden mesh from a stuck sort: the two look identical otherwise.
  useEffect(() => {
    updateDiagnostics({
      showSplat: showLocalSplat,
      worldRenderMode,
      objectRenderMode,
    })
  }, [showLocalSplat, worldRenderMode, objectRenderMode])
  const showObjects = worldRenderMode !== WorldRenderMode.SplatOnly
  const placementEditor = usePlacementEditor({
    slug: desiredSlug,
    objects: desiredObjectAssets,
    allObjectAssets,
    sceneProject,
    baseMetricScaleFactor,
    baseGroundPlaneOffset,
    sceneProjectReady,
    editing,
    hoveredObjectAssetId,
    hoveredObjectInstanceId,
    onObjectHover,
    onProjectSaved: onSceneProjectSaved,
  })
  const activeSceneSun = editing ? placementEditor.sun : sceneProject?.sun
  const activeSunIntensity = activeSceneSun?.intensity ?? sunIntensity
  const activeEnvironmentIntensity = activeSceneSun?.environmentIntensity ?? environmentIntensity
  const activeSunPosition = sunPositionFromRotation(activeSceneSun?.rotation ?? [0, 0, 0])
  const activeMetricScaleFactor = editing ? placementEditor.metricScaleFactor : sceneProject?.metricScaleFactor ?? baseMetricScaleFactor
  const defaultGroundPlaneOffset = baseGroundPlaneOffset * (activeMetricScaleFactor / baseMetricScaleFactor)
  const activeGroundPlaneOffset = editing
    ? placementEditor.groundPlaneOffset
    : sceneProject?.groundPlaneOffset ?? defaultGroundPlaneOffset
  const sceneGroundPlaneColliderEnabled = editing
    ? placementEditor.groundPlaneColliderEnabled
    : sceneProject?.groundPlaneColliderEnabled ?? true
  const activeGroundPlaneColliderEnabled = worldRenderMode === WorldRenderMode.ObjectOnly
    ? true
    : sceneGroundPlaneColliderEnabled
  const sceneShadowCatcherOpacity = editing ? placementEditor.shadowCatcherOpacity : sceneProject?.shadowCatcherOpacity
  const activeShadowCatcherOpacity = shadowCatcherOpacity(sceneShadowCatcherOpacity ?? DEFAULT_SHADOW_CATCHER_OPACITY)
  const sceneShadowCatcherColor = editing ? placementEditor.shadowCatcherColor : sceneProject?.shadowCatcherColor
  const activeShadowCatcherColor = shadowCatcherColor(sceneShadowCatcherColor ?? DEFAULT_SHADOW_CATCHER_COLOR)
  const objectPlacements = sceneProject?.instances ?? placementEditor.instances
  const objectPhysicsAssets = sceneProject?.instances.length ? allObjectAssets : desiredObjectAssets
  const activeControllerMode = editing ? 'fly' : controllerMode
  const hoveredObjectAsset = hoveredObjectAssetId
    ? allObjectAssets.find((asset) => asset.assetId === hoveredObjectAssetId)
      ?? desiredObjectAssets.find((asset) => asset.assetId === hoveredObjectAssetId)
    : undefined
  const activePreviewImageUrl = hoveredObjectAsset?.referenceImageUrl
    ?? hoveredObjectAsset?.thumbnailUrl
    ?? hoveredWorldPreview?.imageUrl
    ?? sourceImageUrl
  const activePreviewAlt = hoveredObjectAsset
    ? `${hoveredObjectAsset.name} reference image`
    : hoveredWorldPreview?.imageUrl
      ? hoveredWorldPreview.alt
      : 'Original source'
  return (
    <>
      <Canvas
        camera={{ fov: 75, near: 0.1, far: 1000 }}
        className="w-full h-full"
        gl={{ antialias: false }}
        shadows={isHighQuality}
      >
        <Suspense fallback={null}>
          <AudioManager urls={worldSfxUrls} />
          <Physics key={`${desiredSlug}:${controllerResetToken}`} gravity={[0, -9.81, 0]}>
            {activeControllerMode === 'fly' ? (
              <FlyController ref={charRef as React.RefObject<FlyControllerHandle>} preserveCameraOnMount={editing} />
            ) : (
              <CharacterController ref={charRef as React.RefObject<CharacterControllerHandle>} />
            )}
            {showScene && colliderUrl && (
              <OptionalAssetBoundary label={colliderUrl} resetKey={colliderUrl}>
                <Suspense fallback={null}>
                  <WorldCollider
                    url={colliderUrl}
                    flipY={flipY}
                    groundPlaneOffset={activeGroundPlaneOffset}
                    metricScaleFactor={activeMetricScaleFactor}
                    shadowOpacity={activeShadowCatcherOpacity}
                    shadowColor={activeShadowCatcherColor}
                  />
                </Suspense>
              </OptionalAssetBoundary>
            )}
            {showObjects && !editing && (
              <Suspense fallback={null}>
                <ObjectGrid
                  objects={objectPhysicsAssets}
                  placements={objectPlacements}
                />
              </Suspense>
            )}
            {showObjects && editing && (
              <Suspense fallback={null}>
                <PlacementEditorScene controller={placementEditor} renderMode={objectRenderMode} />
              </Suspense>
            )}
            <GroundPlane
              groundColliderEnabled={activeGroundPlaneColliderEnabled}
            />
          </Physics>
          {hasSplat && (
            <OptionalAssetBoundary label={splatUrl || localSplatFile?.fileName || 'splat'} resetKey={splatKey}>
              <SplatRenderer
                url={splatUrl}
                fileBytes={localSplatFile?.bytes}
                fileType={localSplatFile?.fileType}
                fileName={localSplatFile?.fileName}
                visible={showLocalSplat}
                groundPlaneOffset={activeGroundPlaneOffset}
                flipY={flipY}
                metricScaleFactor={activeMetricScaleFactor}
                onSplatLoaded={handleSplatLoaded}
                onSplatError={handleSplatError}
              />
            </OptionalAssetBoundary>
          )}
          <directionalLight
            castShadow={isHighQuality && activeSunIntensity > 0}
            color={sunColor}
            intensity={activeSunIntensity}
            position={activeSunPosition}
            shadow-mapSize={[2048, 2048]}
            shadow-bias={-0.0001}
            shadow-normalBias={0.02}
            shadow-camera-near={0.5}
            shadow-camera-far={30}
            shadow-camera-left={-20}
            shadow-camera-right={20}
            shadow-camera-top={20}
            shadow-camera-bottom={-20}
          />
          {panoUrl && (
            <OptionalAssetBoundary label={panoUrl} resetKey={panoUrl} fallback={<DefaultEnvironment intensity={activeEnvironmentIntensity} />}>
              <Suspense fallback={null}>
                <EnvironmentMap panoUrl={panoUrl} intensity={activeEnvironmentIntensity} />
              </Suspense>
            </OptionalAssetBoundary>
          )}
          {!panoUrl && <DefaultEnvironment intensity={activeEnvironmentIntensity} />}
          {butterfliesEnabled && <ButterflyScene />}
          <OriginHelper />
          <DiagnosticsProbe />
          {isHighQuality && <PostProcessing />}
        </Suspense>
      </Canvas>
      {uiVisible && localSplatFile && <SplatDiagnostics />}
      {uiVisible && splatStatus.phase === 'loading' && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center px-6">
          <div className="bg-black/25 rounded px-2 py-1">
            <span className="truncate text-center font-mono text-sm text-white/75 animate-pulse">
              Loading {localSplatFile?.fileName ?? 'world'}…
            </span>
          </div>
        </div>
      )}
      {uiVisible && splatStatus.phase === 'error' && (
        <div className="pointer-events-none fixed inset-0 z-10 flex items-center justify-center px-6">
          <div className="max-w-md rounded bg-black/60 px-3 py-2">
            <p className="text-center font-mono text-sm text-red-300">
              Couldn’t open {localSplatFile?.fileName ?? 'this world'}: {splatStatus.message}
            </p>
            <p className="mt-1 text-center text-xs text-white/60">Try another .spz or .ply file.</p>
          </div>
        </div>
      )}
      {uiVisible && !editing && (
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-10 hidden justify-center sm:flex">
          <p className="rounded bg-black/40 px-2 py-1 font-mono text-[11px] text-white/60">
            Right-drag to look · Scroll to zoom · W A S D to fly · Two fingers on touch
          </p>
        </div>
      )}
      {uiVisible && (
        <SourceImageControls
          activeSourceImageUrl={activePreviewImageUrl}
          previewAlt={activePreviewAlt}
          thumbnailCollapsed={sourceThumbnailCollapsed}
          refreshingWorlds={refreshingWorlds}
          onRefreshWorlds={onRefreshWorlds}
          onThumbnailCollapseToggle={() => setSourceThumbnailCollapsed((collapsed) => !collapsed)}
        />
      )}
      {editing && uiVisible && <PlacementEditorOverlay controller={placementEditor} />}
    </>
  )
}

function SourceImageControls({
  activeSourceImageUrl,
  previewAlt,
  thumbnailCollapsed,
  refreshingWorlds,
  onRefreshWorlds,
  onThumbnailCollapseToggle,
}: {
  activeSourceImageUrl?: string
  previewAlt: string
  thumbnailCollapsed: boolean
  refreshingWorlds: boolean
  onRefreshWorlds?: () => void
  onThumbnailCollapseToggle: () => void
}) {
  if (!activeSourceImageUrl && !import.meta.env.DEV) return null

  return (
    <div className={`pointer-events-none fixed bottom-2 right-2 z-30 hidden md:block ${chrome.enter}`}>
      {activeSourceImageUrl ? (
        thumbnailCollapsed ? (
          <div className="flex items-center gap-1">
            {import.meta.env.DEV && onRefreshWorlds && (
              <RefreshWorldsButton
                refreshing={refreshingWorlds}
                onRefresh={onRefreshWorlds}
                className="pointer-events-auto"
              />
            )}
            <SourceThumbnailCollapseButton
              collapsed={thumbnailCollapsed}
              onToggle={onThumbnailCollapseToggle}
              className="pointer-events-auto"
            />
          </div>
        ) : (
          <div className="relative overflow-hidden rounded-lg border border-white/15 bg-black/70 shadow-lg ring-1 ring-black/30 backdrop-blur-md">
            <img
              src={activeSourceImageUrl}
              alt={previewAlt}
              className="block h-96 aspect-square object-cover"
              draggable={false}
            />
            <div className="absolute bottom-0.5 right-0.5 flex items-center gap-1">
              {import.meta.env.DEV && onRefreshWorlds && (
                <RefreshWorldsButton
                  refreshing={refreshingWorlds}
                  onRefresh={onRefreshWorlds}
                  className="pointer-events-auto"
                />
              )}
              <SourceThumbnailCollapseButton
                collapsed={thumbnailCollapsed}
                onToggle={onThumbnailCollapseToggle}
                className="pointer-events-auto"
              />
            </div>
          </div>
        )
      ) : (
        import.meta.env.DEV && onRefreshWorlds && (
          <RefreshWorldsButton
            refreshing={refreshingWorlds}
            onRefresh={onRefreshWorlds}
            className="pointer-events-auto"
          />
        )
      )}
    </div>
  )
}

function SourceThumbnailCollapseButton({
  collapsed,
  onToggle,
  className = '',
}: {
  collapsed: boolean
  onToggle: () => void
  className?: string
}) {
  const Icon = collapsed ? CaretUpIcon : CaretDownIcon

  return (
    <Tooltip
      content={collapsed ? 'show original source image' : 'collapse original source image'}
      delayDuration={0}
      side="top"
    >
      <AppButton
        onClick={onToggle}
        className={`h-6 w-6 justify-center rounded border border-white/15 bg-black/70 p-0 text-white opacity-70 shadow-lg backdrop-blur-md ${className}`}
        aria-label={collapsed ? 'Show original source image' : 'Collapse original source image'}
        aria-pressed={collapsed}
      >
        <Icon size={15} weight="bold" />
      </AppButton>
    </Tooltip>
  )
}

function RefreshWorldsButton({
  refreshing,
  onRefresh,
  className = '',
}: {
  refreshing: boolean
  onRefresh: () => void
  className?: string
}) {
  return (
    <Tooltip
      content={refreshing ? 'refreshing local assets' : 'refresh local assets'}
      delayDuration={0}
      side="top"
    >
      <AppButton
        onClick={onRefresh}
        active={refreshing}
        className={`h-6 w-6 justify-center rounded border border-white/15 bg-black/70 p-0 text-white shadow-lg backdrop-blur-md ${className}`}
        aria-label="Refresh local assets"
      >
        <ArrowsClockwiseIcon size={12} weight={refreshing ? 'bold' : 'regular'} />
      </AppButton>
    </Tooltip>
  )
}
