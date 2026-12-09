import { useRef, useState, type DragEvent } from 'react'
import { assetUrl } from '../utils/assetUrl'

interface Props {
  onFiles: (files: File[]) => void
}

const ACCEPT = '.spz,.ply'

export function LocalWorldUpload({ onFiles }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')
  const [loadingSample, setLoadingSample] = useState(false)

  // Control for the viewer itself: a tiny (780-splat) rainbow sphere that
  // any working renderer shows unmissably. If this renders on a device but a
  // 1M-splat .spz does not, the failure is file/size specific; if this does
  // not render either, the renderer is broken on that device.
  const trySampleWorld = async () => {
    setLoadingSample(true)
    setError('')
    try {
      const response = await fetch(assetUrl('/sample-world.ply'))
      if (!response.ok) throw new Error(`sample download failed (${response.status})`)
      const bytes = await response.arrayBuffer()
      onFiles([new File([bytes], 'sample-world.ply', { type: 'application/octet-stream' })])
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the sample world.')
    } finally {
      setLoadingSample(false)
    }
  }

  const handleFiles = (list: FileList | File[]) => {
    const files = [...list].filter((file) => /\.spz$/i.test(file.name) || /\.ply$/i.test(file.name))
    if (!files.length) {
      const triedPhoto = [...list].some((file) => /\.(jpe?g|png|heic|webp|gif)$/i.test(file.name))
      setError(
        triedPhoto
          ? 'That is a regular photo, and this viewer can’t open photos. It opens 3D world files (.spz/.ply) — a photo has to be turned into a world file first (see below).'
          : 'That file is not a .spz or .ply splat. Open a Gaussian splat file to view it.',
      )
      return
    }
    setError('')
    onFiles(files)
  }

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setDragging(false)
    if (event.dataTransfer.files.length) handleFiles(event.dataTransfer.files)
  }

  return (
    <div className="min-h-screen w-full overflow-y-auto bg-black text-white">
      <div className="mx-auto flex min-h-screen w-full max-w-2xl flex-col items-center justify-center px-6 py-12 text-center">
        <p className="font-mono text-xs uppercase tracking-[0.3em] text-white/50">image-blaster</p>
        <h1 className="mt-3 text-4xl font-bold leading-tight sm:text-5xl">Open a 3D world file and walk through it</h1>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-white/70">
          Open a Gaussian splat (.spz) file and explore it in 3D right here in your browser.
          Right-drag to look around, scroll to zoom, walk or fly with WASD. Your file stays on
          your device, nothing is uploaded.
        </p>
        <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/50">
          A regular photo can’t be opened here. It first has to be turned into a .spz world
          file — see how below.
        </p>

        <div
          role="button"
          tabIndex={0}
          aria-label="Open a .spz file"
          onClick={() => inputRef.current?.click()}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') inputRef.current?.click()
          }}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`mt-8 w-full cursor-pointer rounded-2xl border-2 border-dashed px-6 py-12 transition-colors ${
            dragging ? 'border-white bg-white/10' : 'border-white/30 bg-white/5 hover:border-white/60'
          }`}
        >
          <p className="text-lg font-semibold">Drop a .spz file here</p>
          <p className="mt-1 text-sm text-white/60">or tap to browse your files</p>
          <p className="mt-4 text-xs text-white/40">.spz or .ply Gaussian splat &middot; stays on this device</p>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          multiple
          className="hidden"
          onChange={(event) => {
            if (event.target.files?.length) handleFiles(event.target.files)
            event.target.value = ''
          }}
        />
        {error && <p className="mt-3 text-sm text-red-400">{error}</p>}

        <button
          type="button"
          onClick={trySampleWorld}
          disabled={loadingSample}
          className="mt-4 rounded-lg border border-white/20 bg-white/5 px-4 py-2 text-sm font-medium text-white/80 hover:bg-white/10 disabled:opacity-50"
        >
          {loadingSample ? 'Loading sample…' : 'No .spz handy? Try a sample world'}
        </button>

        <div className="mt-12 w-full rounded-2xl border border-white/10 bg-white/5 p-6 text-left">
          <h2 className="text-lg font-semibold">How to make a 3D world from a photo</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            This viewer shows worlds; it does not generate them. Generation ran on World Labs
            Marble, but Marble is shutting down on January 8, 2027. Credit purchases ended
            December 8, 2026, new signups are closed, and after January 8 worlds can no longer
            be created, opened, or downloaded. The free plan never could export a .spz file;
            that needed the Standard plan ($20/month).
          </p>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            The successor is World Labs{' '}
            <a className="font-semibold text-white underline" href="https://atlas.worldlabs.ai/" target="_blank" rel="noreferrer">
              Atlas
            </a>
            , a separate product with its own accounts and API keys, whose code and model
            weights are planned for open release in early 2027. Until then, this viewer works
            with any .spz file you already have, from any source.
          </p>
          <p className="mt-4 text-sm leading-relaxed text-white/70">
            Once you have a .spz file, drop it above and walk through it. Sample splats to try
            the viewer with are at{' '}
            <a className="text-white underline" href="https://sparkjs.dev/docs/" target="_blank" rel="noreferrer">
              sparkjs.dev
            </a>
            .
          </p>
        </div>

        <p className="mt-8 text-xs text-white/40">
          Viewer based on{' '}
          <a className="underline" href="https://github.com/neilsonnn/image-blaster" target="_blank" rel="noreferrer">
            image-blaster
          </a>{' '}
          by Neilson Koerner-Safrata, MIT licensed. World generation was by World Labs Marble,
          which shuts down January 8, 2027; its successor is Atlas.
        </p>
      </div>
    </div>
  )
}
