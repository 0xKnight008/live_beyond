import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, LoaderCircle, ScanFace, Upload, X } from 'lucide-react'

type ScanState = 'idle' | 'checking' | 'ready' | 'error'
type Check = { label: string; ok: boolean; detail: string }
type FaceBox = { boundingBox: { x: number; y: number; width: number; height: number } }
type FaceDetectorInstance = { detect: (source: ImageBitmap) => Promise<FaceBox[]> }
type FaceDetectorConstructor = new () => FaceDetectorInstance

export default function PortraitScanner({ onReadyChange }: { onReadyChange: (ready: boolean) => void }) {
  const [state, setState] = useState<ScanState>('idle')
  const [checks, setChecks] = useState<Check[]>([])
  const [preview, setPreview] = useState<string | null>(null)
  const [faceNote, setFaceNote] = useState('Add a portrait to begin the local scan.')
  const [fileName, setFileName] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => () => {
    if (preview) URL.revokeObjectURL(preview)
  }, [preview])

  const clear = () => {
    if (preview) URL.revokeObjectURL(preview)
    setPreview(null)
    setChecks([])
    setState('idle')
    setFileName('')
    setFaceNote('Add a portrait to begin the local scan.')
    onReadyChange(false)
    if (inputRef.current) inputRef.current.value = ''
  }

  const scan = async (file: File | undefined) => {
    if (!file) return
    if (preview) URL.revokeObjectURL(preview)
    setPreview(URL.createObjectURL(file))
    setFileName(file.name)
    setState('checking')
    setChecks([])
    setFaceNote('Reading pixels locally. The original file is not sent to the application server.')
    onReadyChange(false)

    const nextChecks: Check[] = []
    try {
      const typeOk = ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
      nextChecks.push({ label: 'File format', ok: typeOk, detail: typeOk ? 'JPEG, PNG, or WebP' : 'Use JPEG, PNG, or WebP.' })
      const sizeOk = file.size <= 12 * 1024 * 1024
      nextChecks.push({ label: 'File size', ok: sizeOk, detail: sizeOk ? `${(file.size / 1024 / 1024).toFixed(1)} MB · within 12 MB` : 'Keep the file under 12 MB.' })
      if (!typeOk || !sizeOk) throw new Error('Choose a smaller JPEG, PNG, or WebP portrait.')

      const bitmap = await createImageBitmap(file)
      const dimensionOk = bitmap.width >= 512 && bitmap.height >= 512
      nextChecks.push({ label: 'Resolution', ok: dimensionOk, detail: `${bitmap.width} × ${bitmap.height} · minimum 512 × 512` })
      const canvas = document.createElement('canvas')
      const scale = Math.min(1, 256 / Math.max(bitmap.width, bitmap.height))
      canvas.width = Math.max(1, Math.round(bitmap.width * scale))
      canvas.height = Math.max(1, Math.round(bitmap.height * scale))
      const context = canvas.getContext('2d', { willReadFrequently: true })
      if (!context) throw new Error('This browser could not inspect the image.')
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data
      const gray = new Float32Array(canvas.width * canvas.height)
      let brightness = 0
      for (let i = 0; i < gray.length; i += 1) {
        const offset = i * 4
        gray[i] = pixels[offset] * 0.2126 + pixels[offset + 1] * 0.7152 + pixels[offset + 2] * 0.0722
        brightness += gray[i]
      }
      brightness /= gray.length
      let sharpness = 0
      let samples = 0
      for (let y = 1; y < canvas.height - 1; y += 1) {
        for (let x = 1; x < canvas.width - 1; x += 1) {
          const index = y * canvas.width + x
          const laplacian = 4 * gray[index] - gray[index - 1] - gray[index + 1] - gray[index - canvas.width] - gray[index + canvas.width]
          sharpness += laplacian * laplacian
          samples += 1
        }
      }
      sharpness /= Math.max(1, samples)
      const brightnessOk = brightness >= 40 && brightness <= 215
      nextChecks.push({ label: 'Exposure', ok: brightnessOk, detail: brightnessOk ? 'Face area should be readable' : 'Use a brighter, evenly lit photo without heavy backlight.' })
      const sharpnessOk = sharpness >= 55
      nextChecks.push({ label: 'Definition', ok: sharpnessOk, detail: sharpnessOk ? 'Edges contain enough detail for a precheck' : 'The image appears soft. Use a sharper original, not a screenshot.' })

      let faceOk = true
      const Detector = (window as unknown as { FaceDetector?: FaceDetectorConstructor }).FaceDetector
      if (Detector) {
        try {
          const faces = await new Detector().detect(bitmap)
          faceOk = faces.length === 1
          nextChecks.push({ label: 'Face count', ok: faceOk, detail: faces.length === 1 ? 'One face detected locally' : `${faces.length} faces detected · use exactly one unobstructed face` })
          setFaceNote(faceOk ? 'Local scan complete. Provider authorization is still required.' : 'Change the portrait and scan again.')
        } catch {
          nextChecks.push({ label: 'Face count', ok: true, detail: 'Browser face detector could not run; final provider review still applies' })
          setFaceNote('Basic pixel checks finished; single-face verification remains with the provider.')
        }
      } else {
        nextChecks.push({ label: 'Face count', ok: true, detail: 'Not available in this browser; final provider review still applies' })
        setFaceNote('Basic pixel checks finished. Use one centered face; provider review still applies.')
      }
      if (!dimensionOk || !brightnessOk || !sharpnessOk) {
        setFaceNote('Fix the failed checks above, then scan the portrait again.')
      }
      bitmap.close()
      setChecks(nextChecks)
      const ready = nextChecks.every((check) => check.ok) && faceOk && dimensionOk && brightnessOk && sharpnessOk
      setState(ready ? 'ready' : 'error')
      onReadyChange(ready)
    } catch (error) {
      setChecks(nextChecks)
      setState('error')
      setFaceNote(error instanceof Error ? error.message : 'The portrait could not be inspected.')
      onReadyChange(false)
    }
  }

  return (
    <section className="portrait-scanner" aria-labelledby="portrait-scan-title">
      <div className="scanner-heading">
        <div><p className="account-eyebrow">LOCAL PORTRAIT PRECHECK</p><h3 id="portrait-scan-title">Scan before you authorize.</h3></div>
        <ScanFace aria-hidden="true" />
      </div>
      <p className="scanner-privacy">Your original stays in this browser tab. Only an authorization record and private asset reference are created later.</p>
      <input ref={inputRef} className="visually-hidden" id="portrait-file" type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void scan(event.target.files?.[0])} />
      {preview ? <div className="portrait-preview">
        <img src={preview} alt="Local portrait precheck preview" />
        <button type="button" className="icon-button" onClick={clear} aria-label="Remove local portrait"><X aria-hidden="true" /></button>
        <span>{fileName}</span>
      </div> : <label className="portrait-drop" htmlFor="portrait-file"><Upload aria-hidden="true" /><strong>Choose a portrait</strong><span>Front-facing · one person · no heavy filter</span></label>}
      {state === 'checking' && <p className="scan-progress" role="status"><LoaderCircle className="spin" aria-hidden="true" />Scanning locally…</p>}
      {checks.length > 0 && <ul className="scan-checks">{checks.map((check) => <li key={check.label} className={check.ok ? 'check-ok' : 'check-failed'}>
        {check.ok ? <CheckCircle2 aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}<div><strong>{check.label}</strong><span>{check.detail}</span></div>
      </li>)}</ul>}
      <p className={`scan-note ${state === 'error' ? 'is-error' : ''}`} role="status">{faceNote}</p>
      <p className="scan-disclaimer">Precheck only — not liveness detection, final compliance review, or provider approval.</p>
    </section>
  )
}
