import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Field, Notice } from '@/components/shared'
import { readBinary } from '@/storage/opfs'
import { validMask } from './cards'
import type { Mask, StudyImage } from './model'

export const imageTypes = 'image/png,image/jpeg,image/webp,image/gif,image/avif'

function styleMask(mask: Mask) {
  return { left: `${100 * mask.x}%`, top: `${100 * mask.y}%`, width: `${100 * mask.width}%`, height: `${100 * mask.height}%` }
}

export function RecallImage({ image, mask }: { image: StudyImage; mask?: Mask }) {
  const [resource, setResource] = useState<{ key: string; url: string }>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    let url = ''
    void readBinary(image.key).then(file => {
      if (!active) return
      url = URL.createObjectURL(file)
      setResource({ key: image.key, url })
    }).catch(() => { if (active) setError(image.key) })
    return () => { active = false; if (url) URL.revokeObjectURL(url) }
  }, [image.key])
  if (error === image.key) return <Notice>The image is unavailable on this device.</Notice>
  if (resource?.key !== image.key) return <p role="status">Loading image…</p>
  return <div className="recall-image">
    <img src={resource.url} alt={image.alt || 'Study diagram'} width={image.width} height={image.height} />
    {mask && <span className="recall-mask" style={styleMask(mask)} aria-label="Covered region" role="img" />}
  </div>
}

const coordinates = ['x', 'y', 'width', 'height'] as const
const names = ['Left', 'Top', 'Width', 'Height']
const initialMask = { x: .25, y: .25, width: .25, height: .25 }

export function MaskEditor({ file, masks, setMasks }: {
  file: File | undefined; masks: Mask[]; setMasks: (masks: Mask[]) => void
}) {
  const [url, setUrl] = useState('')
  const [draft, setDraft] = useState(initialMask)
  const [error, setError] = useState('')
  const [dragged, setDragged] = useState<Mask>()
  const start = useRef<{ x: number; y: number } | null>(null)
  useEffect(() => {
    if (!file) return
    const objectUrl = URL.createObjectURL(file)
    setUrl(objectUrl)
    return () => URL.revokeObjectURL(objectUrl)
  }, [file])

  function point(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect()
    return {
      x: Math.max(0, Math.min(1, (event.clientX - box.left) / box.width)),
      y: Math.max(0, Math.min(1, (event.clientY - box.top) / box.height)),
    }
  }

  function rect(event: PointerEvent<HTMLDivElement>) {
    const end = point(event)
    const origin = start.current!
    return {
      x: Math.min(end.x, origin.x), y: Math.min(end.y, origin.y),
      width: Math.abs(end.x - origin.x), height: Math.abs(end.y - origin.y),
    }
  }

  function add(mask: Mask) {
    if (!validMask(mask)) {
      setError('Keep the mask inside the image and give it a positive width and height.')
      return
    }
    if (masks.length >= 100) {
      setError('Use up to 100 masks per image.')
      return
    }
    setError('')
    setMasks([...masks, mask])
  }

  return <>
    {file && url && <div className="recall-image mask-editor"
      onPointerDown={event => {
        if (!event.isPrimary || event.button !== 0) return
        start.current = point(event)
        event.currentTarget.setPointerCapture(event.pointerId)
      }}
      onPointerMove={event => { if (event.isPrimary && start.current) setDragged(rect(event)) }}
      onPointerUp={event => {
        if (!event.isPrimary || !start.current) return
        const mask = rect(event)
        if (mask.width > .005 && mask.height > .005) add(mask)
        start.current = null
        setDragged(undefined)
      }}
      onPointerCancel={() => { start.current = null; setDragged(undefined) }}>
      <img src={url} alt="Image occlusion preview" draggable={false} />
      {[...masks, ...(dragged ? [dragged] : [])].map((mask, index) =>
        <span key={index} className="recall-mask" style={styleMask(mask)} aria-hidden="true" />)}
    </div>}
    <div className="recall-fields">
      {coordinates.map((key, index) => <Field key={key} label={`${names[index]} (0–1)`}>
        <input type="number" inputMode="decimal" min="0" max="1" step="any" value={Number.isNaN(draft[key]) ? '' : draft[key]}
          onChange={event => setDraft({ ...draft, [key]: event.target.valueAsNumber })} />
      </Field>)}
    </div>
    <div className="recall-actions">
      <Button type="button" variant="outline" disabled={!file} onClick={() => add(draft)}>Add mask</Button>
      {masks.map((_, index) => <Button key={index} type="button" variant="ghost"
        onClick={() => setMasks(masks.filter((_, i) => i !== index))}>Remove mask {index + 1}</Button>)}
    </div>
    {error && <Notice>{error}</Notice>}
  </>
}
