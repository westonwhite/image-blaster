import { useRef, useState, type DragEvent } from 'react'

interface Props {
  onFiles: (files: File[]) => void
}

const ACCEPT = '.spz,.ply'

export function LocalWorldUpload({ onFiles }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)
  const [error, setError] = useState('')

  const handleFiles = (list: FileList | File[]) => {
    const files = [...list].filter((file) => /\.spz$/i.test(file.name) || /\.ply$/i.test(file.name))
    if (!files.length) {
      setError('That file is not a .spz or .ply splat. Open a Gaussian splat file to view it.')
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
        <h1 className="mt-3 text-4xl font-bold leading-tight sm:text-5xl">Turn a photo into a 3D world you can walk through</h1>
        <p className="mt-4 max-w-xl text-base leading-relaxed text-white/70">
          Open a Gaussian splat (.spz) file and explore it in 3D right here in your browser.
          Drag to orbit, scroll to zoom, walk or fly with WASD. Your file stays on your device,
          nothing is uploaded.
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

        <div className="mt-12 w-full rounded-2xl border border-white/10 bg-white/5 p-6 text-left">
          <h2 className="text-lg font-semibold">How to make a 3D world from a photo</h2>
          <p className="mt-2 text-sm leading-relaxed text-white/70">
            This viewer shows worlds; it does not generate them. Generation runs on World Labs
            Marble, and costs about $1.26 per world. Two ways to make one:
          </p>
          <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm leading-relaxed text-white/80">
            <li>
              <a className="font-semibold text-white underline" href="https://marble.worldlabs.ai/" target="_blank" rel="noreferrer">
                Marble web app
              </a>
              {' '}— upload a photo, it builds the world in your browser. The free plan includes
              4 generations; downloading the .spz file to open here needs the Standard plan
              ($20/month).
            </li>
            <li>
              <a className="font-semibold text-white underline" href="https://platform.worldlabs.ai/" target="_blank" rel="noreferrer">
                World Labs API
              </a>
              {' '}— pay as you go, $5 minimum credit purchase, about $1.26 per world from a
              single photo. This is what the image-blaster pipeline uses, plus optional 3D
              objects (about $0.46 each) and sounds. Ask Muse to wire up the full
              upload-a-photo flow when you have an API key.
            </li>
          </ol>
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
          by Neilson Koerner-Safrata, MIT licensed. Worlds are generated by World Labs Marble.
        </p>
      </div>
    </div>
  )
}
