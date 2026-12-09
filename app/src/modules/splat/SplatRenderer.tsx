import { useMemo, useRef, useEffect, useState } from 'react'
import { extend, useThree, useFrame } from '@react-three/fiber'
import { SplatMesh, SparkRenderer, SplatFileType } from '@sparkjsdev/spark'
import * as THREE from 'three'
import { useDebugStore } from '../../store/debug'
import { updateDiagnostics } from '../../utils/diagnostics'
import { installSortWatchdog, type SortWatchdogHandle } from '../../utils/sortWatchdog'
import { ViewerQuality } from '../../types/world'

// Patch Spark's default vertex shader to swap the linear thin-lens CoC formula
// for a configurable curve: zero blur within `sharpRange` of the focal plane,
// then exponential growth at `falloffRate` per world unit beyond it. The
// existing `apertureAngle` uniform stays as the overall blur strength.
const ORIGINAL_FOCUS_BLUR =
  'float focusBlur = abs((-viewCenter.z - focalDistance) / viewCenter.z);'
const CUSTOM_FOCUS_BLUR = `float dist = -viewCenter.z;
            float diff = abs(dist - focalDistance);
            float beyond = max(0.0, diff - sharpRange);
            float focusBlur = exp(beyond * falloffRate) - 1.0;`
const APERTURE_DECL = 'uniform float apertureAngle;'
const APERTURE_DECL_PLUS = `uniform float apertureAngle;
uniform float sharpRange;
uniform float falloffRate;`
const DEFAULT_SHARP_RANGE = 2
const DEFAULT_FALLOFF_RATE = 0.3

const SparkRendererEl = extend(SparkRenderer)
const SplatMeshEl = extend(SplatMesh)
const ignoreRaycast: THREE.Object3D['raycast'] = () => {}

interface Props {
  url: string
  /** Raw splat bytes for files opened on this device; when present these are
   * loaded instead of `url`, with an explicit file type, so the loader never
   * has to fetch a blob: URL or guess the format from a missing extension. */
  fileBytes?: Uint8Array
  fileType?: 'spz' | 'ply'
  fileName?: string
  visible?: boolean
  groundPlaneOffset?: number
  flipY?: boolean
  metricScaleFactor?: number
  /** Called with the loaded mesh and its splat count. */
  onSplatLoaded?: (mesh: SplatMesh, numSplats: number) => void
  /** Called when the load fails. Spark has no onError option; the failure
   * surfaces as a rejection of the mesh's `initialized` promise, which used
   * to go nowhere and left the viewer showing an empty grey scene. */
  onSplatError?: (error: Error) => void
}


export function SplatRenderer({
  url,
  fileBytes,
  fileType,
  fileName,
  visible = true,
  groundPlaneOffset = 0,
  flipY,
  metricScaleFactor = 1,
  onSplatLoaded,
  onSplatError,
}: Props) {
    const renderer = useThree((state) => state.gl)
    const viewerQuality = useDebugStore((s) => s.viewerQuality)
    const splatRef = useRef<SplatMesh>(null)
    const sparkRef = useRef<SparkRenderer>(null)
    const watchdogRef = useRef<SortWatchdogHandle | null>(null)
    // Splat count once a file has loaded; installing the sort watchdog is
    // keyed off this so it starts only after a real load (numSplats is
    // known exactly here, from the load callback).
    const [loadedSplats, setLoadedSplats] = useState<number | null>(null)
    const encodeLinear = viewerQuality === ViewerQuality.High
    const initialEncodeLinear = useRef(encodeLinear)

    // Hold the callbacks in refs so their identity never reconstructs the mesh.
    const onLoadedRef = useRef(onSplatLoaded)
    const onErrorRef = useRef(onSplatError)
    useEffect(() => {
      onLoadedRef.current = onSplatLoaded
      onErrorRef.current = onSplatError
    })

    // Patch the SparkRenderer's vertex shader once to add our custom CoC curve
    // and inject `sharpRange` / `falloffRate` uniforms.
    useEffect(() => {
      const spark = sparkRef.current
      if (!spark) return
      const mat = spark.material
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const u = mat.uniforms as any
      if (!u.sharpRange) u.sharpRange = { value: DEFAULT_SHARP_RANGE }
      if (!u.falloffRate) u.falloffRate = { value: DEFAULT_FALLOFF_RATE }
      if (!mat.vertexShader.includes('uniform float sharpRange;')) {
        mat.vertexShader = mat.vertexShader
          .replace(APERTURE_DECL, APERTURE_DECL_PLUS)
          .replace(ORIGINAL_FOCUS_BLUR, CUSTOM_FOCUS_BLUR)
        mat.needsUpdate = true
      }
    }, [])

    useFrame(() => {
      const spark = sparkRef.current
      if (!spark) return
      // Report the sort/draw internals so the diagnostics HUD can tell a
      // decoded-but-never-sorted load (activeSplats 0, no ordering texture)
      // from a sorted load that draws. The load phase alone only means the
      // file decoded; the splats only draw once the worker sort finishes.
      // The spark mesh's own visibility/scene/rendered state matters too:
      // the old HUD line read the child SplatMesh, which stays visible even
      // when the parent SparkRenderer mesh is hidden by a persisted
      // non-Lit render mode — and a hidden parent never runs
      // onBeforeRender, so its sort never starts and instanceCount stays
      // Infinity. Read the parent's own mesh here.
      updateDiagnostics({
        activeSplats: spark.activeSplats,
        instanceCount: (spark.geometry as THREE.InstancedBufferGeometry).instanceCount,
        orderingReady: spark.orderingTexture !== null,
        sortBusy: spark.sorting,
        sparkVisible: spark.visible,
        sparkInScene: spark.parent !== null,
        sparkRendered: (spark.geometry as THREE.InstancedBufferGeometry).instanceCount !== Infinity,
      })
      const s = useDebugStore.getState()
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const u = spark.material.uniforms as any
      if (s.viewerQuality === ViewerQuality.High && s.dofEnabled) {
        spark.focalDistance = s.focalDistance
        spark.apertureAngle = s.apertureAngle
        spark.falloff = s.falloff
        if (u.sharpRange) u.sharpRange.value = Number.isFinite(s.sharpRange) ? s.sharpRange : DEFAULT_SHARP_RANGE
        if (u.falloffRate) u.falloffRate.value = s.falloffRate > 0 ? s.falloffRate : DEFAULT_FALLOFF_RATE
      } else {
        spark.focalDistance = 0
        spark.apertureAngle = 0
        spark.falloff = 1
      }
    })

    useEffect(() => {
      if (splatRef.current) splatRef.current.raycast = ignoreRaycast
      if (sparkRef.current) sparkRef.current.raycast = ignoreRaycast
    }, [])

    useEffect(() => {
      if (sparkRef.current) sparkRef.current.encodeLinear = encodeLinear
    }, [encodeLinear])

    const sparkArgs = useMemo(() => ({ renderer, enableLod: true, encodeLinear: initialEncodeLinear.current }), [renderer])
    const splatArgs = useMemo(
      () => {
        const onLoad = (mesh: SplatMesh) => {
          setLoadedSplats(mesh.numSplats)
          onLoadedRef.current?.(mesh, mesh.numSplats)
        }
        // Bytes first: explicit type, no fetch, no extension guessing.
        if (fileBytes) {
          return {
            fileBytes,
            fileType: fileType === 'ply' ? SplatFileType.PLY : SplatFileType.SPZ,
            fileName,
            onLoad,
          }
        }
        return { url, onLoad }
      },
      [url, fileBytes, fileType, fileName],
    )

    // Watch the async sort pipeline (GPU readback + WASM worker) once a
    // file has loaded. It can hang silently on some mobile GPUs with no
    // error surfacing, leaving the viewer grey with activeSplats 0. The
    // watchdog times out a stalled sort, retries it, and finally falls
    // back to an unsorted identity ordering so the splats draw at all.
    useEffect(() => {
      if (loadedSplats === null || !sparkRef.current) return
      const spark = sparkRef.current
      watchdogRef.current?.dispose()
      watchdogRef.current = installSortWatchdog(spark, loadedSplats)
      return () => {
        watchdogRef.current?.dispose()
        watchdogRef.current = null
      }
    }, [loadedSplats])

    // Surface load failures instead of leaving an empty scene. `initialized`
    // rejects when the worker-side decode fails; without this the rejection
    // was unhandled and invisible.
    useEffect(() => {
      const mesh = splatRef.current
      if (!mesh) return
      let cancelled = false
      mesh.initialized.catch((error: unknown) => {
        if (cancelled) return
        onErrorRef.current?.(error instanceof Error ? error : new Error(String(error)))
      })
      return () => {
        cancelled = true
      }
    }, [splatArgs])

    return (
      <SparkRendererEl ref={sparkRef} args={[sparkArgs]} visible={visible}>
        <group position={[0, groundPlaneOffset, 0]} rotation={[flipY ? Math.PI : 0, 0, 0]} scale={metricScaleFactor}>
          <SplatMeshEl ref={splatRef} args={[splatArgs]} />
        </group>
      </SparkRendererEl>
    )
}
