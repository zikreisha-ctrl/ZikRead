import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { Plus, X } from '@phosphor-icons/react'
import { Slider } from '@/components/ui/slider'
import { Switch } from '@/components/ui/switch'
import type { InkStyle } from './ink-history'

export interface InkSwatch {
  id: string
  label: string
  color: string
  custom?: boolean
}

export const defaultInkSwatches: InkSwatch[] = [
  { id: 'ink', label: 'Charcoal ink', color: '#191817' },
  { id: 'cobalt', label: 'Cobalt ink', color: '#214DB7' },
  { id: 'sage', label: 'Sage ink', color: '#3D6B59' },
  { id: 'ochre', label: 'Ochre ink', color: '#B58A2E' },
  { id: 'terracotta', label: 'Terracotta ink', color: '#B4432F' },
  { id: 'highlighter', label: 'Highlighter yellow', color: '#EFD326' },
]

function hexToHsl(hex: string): [number, number, number] {
  const clean = hex.replace('#', '')
  const normalized = clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean.padEnd(6, '0').slice(0, 6)
  const r = parseInt(normalized.slice(0, 2), 16) / 255
  const g = parseInt(normalized.slice(2, 4), 16) / 255
  const b = parseInt(normalized.slice(4, 6), 16) / 255
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  if (max === min) return [0, 0, Math.round(l * 100)]
  const d = max - min
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min)
  let h = 0
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0)
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  return [Math.round(h * 60), Math.round(s * 100), Math.round(l * 100)]
}

function hslToHex(h: number, s: number, l: number) {
  const sNorm = Math.max(0, Math.min(100, s)) / 100
  const lNorm = Math.max(0, Math.min(100, l)) / 100
  const c = (1 - Math.abs(2 * lNorm - 1)) * sNorm
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = lNorm - c / 2
  let r = 0
  let g = 0
  let b = 0
  if (h < 60) [r, g, b] = [c, x, 0]
  else if (h < 120) [r, g, b] = [x, c, 0]
  else if (h < 180) [r, g, b] = [0, c, x]
  else if (h < 240) [r, g, b] = [0, x, c]
  else if (h < 300) [r, g, b] = [x, 0, c]
  else [r, g, b] = [c, 0, x]
  const byte = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0')
  return `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase()
}

export function InkStylePopover({
  style,
  swatches,
  doubleTapUndo,
  onChangeStyle,
  onAddSwatch,
  onRemoveSwatch,
  onToggleDoubleTapUndo,
  onClose,
}: {
  style: InkStyle
  swatches: InkSwatch[]
  doubleTapUndo: boolean
  onChangeStyle: (patch: Partial<InkStyle>) => void
  onAddSwatch: (color: string) => void
  onRemoveSwatch: (id: string) => void
  onToggleDoubleTapUndo: (enabled: boolean) => void
  onClose: () => void
}) {
  const [hsl, setHsl] = useState<[number, number, number]>(() => hexToHsl(style.color))
  const [hexDraft, setHexDraft] = useState(style.color.toUpperCase())
  const wheelRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  useEffect(() => {
    setHsl(hexToHsl(style.color))
    setHexDraft(style.color.toUpperCase())
  }, [style.color])

  function applyHsl(nextH: number, nextS: number, nextL: number) {
    const clampedH = ((nextH % 360) + 360) % 360
    const clampedS = Math.max(0, Math.min(100, Math.round(nextS)))
    const clampedL = Math.max(5, Math.min(95, Math.round(nextL)))
    setHsl([clampedH, clampedS, clampedL])
    const hex = hslToHex(clampedH, clampedS, clampedL)
    setHexDraft(hex)
    onChangeStyle({ color: hex })
  }

  function pickFromPad(event: ReactPointerEvent<HTMLDivElement>) {
    const pad = wheelRef.current
    if (!pad) return
    const rect = pad.getBoundingClientRect()
    const x = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width))
    const y = Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height))
    const s = x * 100
    const l = (1 - y) * 85 + 8
    applyHsl(hsl[0], s, l)
  }

  const normalizedColor = style.color.toUpperCase()
  const alreadySaved = swatches.some(s => s.color.toUpperCase() === normalizedColor)

  return (
    <div className="ink-picker-popover" role="dialog" aria-label="Ink color, width, and opacity">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-hairline">
        <span className="text-xs font-medium text-ink">Ink style</span>
        <button
          type="button"
          className="ink-size-btn"
          aria-label="Close ink picker"
          onClick={onClose}
        >
          <X size={14} weight="regular" aria-hidden="true" />
        </button>
      </div>

      {/* Interactive HSL Gradient Pad */}
      <div
        ref={wheelRef}
        className="ink-hsl-pad"
        style={{
          background: `linear-gradient(to top, #000000 0%, transparent 50%, #ffffff 100%), linear-gradient(to right, hsl(${hsl[0]}, 0%, 50%), hsl(${hsl[0]}, 100%, 50%))`,
        }}
        role="slider"
        tabIndex={0}
        aria-label="Saturation and lightness picker"
        aria-valuetext={normalizedColor}
        onPointerDown={e => {
          dragging.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
          pickFromPad(e)
        }}
        onPointerMove={e => {
          if (dragging.current) pickFromPad(e)
        }}
        onPointerUp={() => { dragging.current = false }}
        onPointerCancel={() => { dragging.current = false }}
      >
        <span
          className="ink-hsl-cursor"
          style={{
            left: `${hsl[1]}%`,
            top: `${Math.max(0, Math.min(100, (1 - (hsl[2] - 8) / 85) * 100))}%`,
            backgroundColor: style.color,
          }}
          aria-hidden="true"
        />
      </div>

      {/* Hue Wheel / Spectrum Slider */}
      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between text-[11px] text-ink-muted">
          <label htmlFor="ink-hue-range">Hue</label>
          <span className="font-mono-num">{hsl[0]}°</span>
        </div>
        <input
          id="ink-hue-range"
          type="range"
          min={0}
          max={359}
          value={hsl[0]}
          className="ink-hue-slider"
          aria-label="Color hue"
          onChange={e => applyHsl(Number(e.target.value), hsl[1], hsl[2])}
        />
      </div>

      {/* Hex + Native Color Wheel Input + Save Favorite */}
      <div className="flex items-center gap-2">
        <input
          type="color"
          aria-label="System color wheel"
          value={/^#[0-9A-Fa-f]{6}$/.test(style.color) ? style.color : '#191817'}
          className="h-7 w-7 cursor-pointer rounded border border-hairline bg-transparent p-0.5 shrink-0"
          onChange={e => onChangeStyle({ color: e.target.value.toUpperCase() })}
        />
        <input
          type="text"
          aria-label="Hex color"
          value={hexDraft}
          maxLength={7}
          spellCheck={false}
          className="h-7 min-w-0 flex-1 rounded border border-hairline bg-canvas px-2 font-mono-num text-xs text-ink"
          onChange={e => {
            const raw = e.target.value
            setHexDraft(raw)
            if (/^#[0-9A-Fa-f]{6}$/.test(raw)) onChangeStyle({ color: raw.toUpperCase() })
          }}
        />
        <button
          type="button"
          className="inline-flex h-7 shrink-0 items-center gap-1 rounded border border-hairline px-2 text-xs text-ink-muted hover:bg-surface-hover hover:text-ink disabled:opacity-40"
          disabled={alreadySaved}
          aria-label="Save current color to favorite swatches"
          onClick={() => onAddSwatch(normalizedColor)}
        >
          <Plus size={12} weight="regular" aria-hidden="true" />
          Save
        </button>
      </div>

      {/* Favorite Swatches */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Favorite ink swatches">
        {swatches.map(item => {
          const active = item.color.toUpperCase() === normalizedColor
          return (
            <div key={item.id} className="relative inline-flex items-center">
              <button
                type="button"
                className="ink-swatch"
                style={{ backgroundColor: item.color }}
                aria-label={item.label}
                aria-pressed={active}
                title={item.label}
                onClick={() => onChangeStyle({ color: item.color })}
              />
              {item.custom && (
                <button
                  type="button"
                  className="ink-swatch-remove"
                  aria-label={`Remove swatch ${item.color}`}
                  onClick={() => onRemoveSwatch(item.id)}
                >
                  ×
                </button>
              )}
            </div>
          )
        })}
      </div>

      {/* Stroke Width Slider + Live Dot Preview */}
      <div className="flex flex-col gap-1.5 pt-1 border-t border-hairline">
        <div className="flex items-center justify-between text-[11px] text-ink-muted">
          <span>Stroke width</span>
          <span className="inline-flex items-center gap-2 font-mono-num">
            <span
              className="inline-block rounded-full"
              style={{
                width: Math.min(20, Math.max(4, Math.round(style.strokeWidth * 0.7))),
                height: Math.min(20, Math.max(4, Math.round(style.strokeWidth * 0.7))),
                backgroundColor: style.color,
                opacity: style.opacity,
              }}
              aria-hidden="true"
            />
            {Math.round(style.strokeWidth)}px
          </span>
        </div>
        <Slider
          min={2}
          max={44}
          step={1}
          value={[style.strokeWidth]}
          thumbLabel="Stroke width"
          onValueChange={([next]) => onChangeStyle({ strokeWidth: next })}
        />
      </div>

      {/* Opacity Slider */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between text-[11px] text-ink-muted">
          <span>Opacity</span>
          <span className="font-mono-num">{Math.round(style.opacity * 100)}%</span>
        </div>
        <Slider
          min={0.1}
          max={1}
          step={0.05}
          value={[style.opacity]}
          thumbLabel="Ink opacity"
          onValueChange={([next]) => onChangeStyle({ opacity: Number(next.toFixed(2)) })}
        />
      </div>

      {/* Double-Tap Undo Toggle */}
      <div className="flex items-center justify-between gap-2 pt-2 border-t border-hairline">
        <label htmlFor="ink-double-tap-undo" className="text-xs text-ink-muted">
          Double-tap / two-finger undo
        </label>
        <Switch
          id="ink-double-tap-undo"
          checked={doubleTapUndo}
          onCheckedChange={onToggleDoubleTapUndo}
        />
      </div>
    </div>
  )
}
