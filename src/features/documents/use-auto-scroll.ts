import { useEffect, useRef, useState, type RefObject } from 'react'
import { db } from '@/db/dexie'
import type { DocumentRecord, Tool } from './model'
import { ScrollController, type ScrollFeedback } from './scroll-control'

interface ManualSample {
  page: number
  start: number
  position: number
  time: number
  requestedUp: boolean
}

export function useAutoScroll({
  reader, record, current, pageAt, tool, density, onError,
}: {
  reader: RefObject<HTMLDivElement | null>
  record: DocumentRecord
  current: RefObject<number>
  pageAt: () => number
  tool: Tool
  density: RefObject<Map<number, number>>
  onError: (error: unknown) => void
}) {
  const [controller] = useState(() => new ScrollController())
  const [enabled, setEnabled] = useState(false)
  const [stylus, setStylus] = useState(false)
  const [paused, setPaused] = useState(false)
  const [ready, setReady] = useState(false)
  const [speedMultiplier, setSpeedMultiplierState] = useState(1)
  const toolLock = tool === 'Pen' || tool === 'Highlighter' || tool === 'Text Box'
  const locked = stylus || toolLock
  const drawingTool = useRef(false)
  const discardManual = useRef<() => void>(() => {})
  const lockedRef = useRef(false)

  function setSpeedMultiplier(next: number) {
    const applied = controller.setSpeedMultiplier(next)
    setSpeedMultiplierState(applied)
    return applied
  }

  useEffect(() => {
    let live = true
    void db.page_speeds.where('[docId+page]').between([record.id, 0], [record.id, record.pages.length])
      .toArray().then(rows => {
        if (!live) return
        rows.forEach(row => controller.seed(row.page, row.speed))
        setReady(true)
      }).catch(onError)
    return () => { live = false }
  }, [controller, onError, record.id, record.pages.length])

  useEffect(() => {
    drawingTool.current = toolLock
    lockedRef.current = locked
    if (locked) discardManual.current()
  }, [locked, toolLock])

  function pageDensity(page: number) {
    return density.current.get(page) ?? record.pages[page].density
  }

  function feedback(event: ScrollFeedback, now: number) {
    const speed = controller.feedback(event, now, pageDensity(event.page))
    if (speed !== undefined) {
      void db.page_speeds.put({ docId: record.id, page: event.page, speed }).catch(onError)
    }
  }

  useEffect(() => {
    const root = reader.current
    if (!root || !enabled || !ready) return
    let sample: ManualSample | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let frame = 0
    let startPosition = root.scrollTop
    let lastFrame = 0
    let carry = 0
    let scrub = false
    let navigationUntil = 0
    let touching = false
    let wasStopped: boolean | undefined

    function discard() {
      clearTimeout(timer)
      sample = undefined
    }
    discardManual.current = discard

    function start(requestedUp = false) {
      const now = performance.now()
      if (lockedRef.current || scrub || now < navigationUntil) return
      if (!sample) sample = { page: pageAt(), time: now, start: root!.scrollTop, position: root!.scrollTop, requestedUp }
      else sample.requestedUp = requestedUp || sample.requestedUp
      defer()
    }

    function defer() {
      clearTimeout(timer)
      timer = setTimeout(commit, 155)
    }

    function commit() {
      const last = sample
      if (!last) return
      discard()
      const now = performance.now()
      const offset = last.position - last.start
      if ((offset !== 0 || last.requestedUp) && !lockedRef.current) {
        feedback({
          page: last.page, destination: pageAt(), kind: 'manual',
          velocity: offset === 0 ? -24 : offset * 1000 / Math.max(40, now - last.time - 130),
        }, now)
      }
    }

    function onScroll() {
      if (!sample) return
      const position = root!.scrollTop
      if (sample.position === position) return
      if (Math.abs(pageAt() - sample.page) > 2) {
        discard()
        navigationUntil = performance.now() + 400
        return
      }
      sample.position = position
      defer()
    }

    function key(event: KeyboardEvent) {
      if (event.target !== root) return
      if (event.key === 'Home' || event.key === 'End' || event.ctrlKey || event.metaKey) {
        discard()
        navigationUntil = performance.now() + 400
      } else if (['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', ' '].includes(event.key)) {
        start(event.key === 'ArrowUp' || event.key === 'PageUp' || event.key === ' ' && event.shiftKey)
      }
    }

    function wheel(event: WheelEvent) { start(event.deltaY < 0) }
    function touch() { start() }

    function pointer(event: PointerEvent) {
      if (event.pointerType === 'pen') {
        lockedRef.current = true
        setStylus(true)
        discard()
      } else if (event.pointerType === 'touch') {
        touching = true
      } else if (event.target === root) {
        const gutter = root!.offsetWidth - root!.clientWidth
        const rect = root!.getBoundingClientRect()
        if (gutter > 2 && (event.clientX >= rect.right - gutter || event.clientX < rect.left + root!.clientLeft)) {
          scrub = true
          discard()
        }
      }
    }

    function release(event: PointerEvent) {
      if (event.pointerType === 'pen') {
        lockedRef.current = drawingTool.current
        setStylus(false)
      }
      if (event.pointerType === 'touch') touching = false
      if (scrub) {
        navigationUntil = performance.now() + 240
        scrub = false
      }
    }

    function tick(time: number) {
      const stopped = time < controller.pausedUntil
      if (stopped !== wasStopped) {
        wasStopped = stopped
        setPaused(stopped)
      }
      const position = root!.scrollTop
      if (!lastFrame || position !== startPosition) carry = 0
      if (lastFrame && !sample && !scrub && !touching && !lockedRef.current && !stopped && time >= navigationUntil) {
        const page = current.current
        carry += controller.speed(page, pageDensity(page)) * Math.min(50, time - lastFrame) / 1000
        if (carry >= 1) {
          const whole = Math.floor(carry)
          root!.scrollTop += whole
          carry -= whole
        }
      }
      startPosition = root!.scrollTop
      lastFrame = time
      frame = requestAnimationFrame(tick)
    }

    root.addEventListener('scroll', onScroll, { passive: true })
    root.addEventListener('wheel', wheel, { passive: true })
    root.addEventListener('touchmove', touch, { passive: true })
    root.addEventListener('keydown', key)
    root.addEventListener('pointerdown', pointer, true)
    window.addEventListener('pointerup', release)
    window.addEventListener('pointercancel', release)
    frame = requestAnimationFrame(tick)
    return () => {
      discard()
      discardManual.current = () => {}
      cancelAnimationFrame(frame)
      root.removeEventListener('scroll', onScroll)
      root.removeEventListener('wheel', wheel)
      root.removeEventListener('touchmove', touch)
      root.removeEventListener('keydown', key)
      root.removeEventListener('pointerdown', pointer, true)
      window.removeEventListener('pointerup', release)
      window.removeEventListener('pointercancel', release)
    }
  // Record identity and the reader callbacks stay stable for the open document.
  // Changing tools updates the lock without restarting the loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [controller, enabled, ready, pageAt])

  function navigate(destination: number, kind: 'skip' | 'back' | 'navigation') {
    discardManual.current()
    if (ready && kind !== 'navigation' && (destination !== current.current || kind === 'back')) {
      feedback({ page: current.current, destination, kind }, performance.now())
    }
  }

  function toggle() {
    setStylus(false)
    setEnabled(value => !value)
  }

  return { enabled, locked, paused, speedMultiplier, setSpeedMultiplier, toggle, navigate }
}
