import { useEffect, useRef } from 'react'
import { LINES, MAP_CSS, mapKey } from '@prwalk/map.js'
import { cn } from '@/lib/utils'

/**
 * A map drawn by the command-line tool's own code, which escapes every name it is given.
 * Its links point at the ids of parts and steps; here a click selects one instead.
 */
export function SvgMap({ svg, selected, onSelect, flow }: { svg: string; selected?: string; onSelect: (id: string) => void; flow?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    for (const a of ref.current?.querySelectorAll('a') ?? []) {
      if (a.getAttribute('href') === `#${selected}`) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current')
    }
    // Lines and parts carry the numbers of their flows (n1, n2, ...). Everything off the chosen flow fades.
    for (const el of ref.current?.querySelectorAll('.ln, .pt') ?? []) el.classList.toggle('off', flow !== undefined && !el.classList.contains(`n${flow + 1}`))
  }, [svg, selected, flow])
  return (
    <div
      ref={ref}
      className="app-map"
      onClick={(e) => {
        const href = (e.target as Element).closest('a')?.getAttribute('href')
        if (!href) return
        e.preventDefault()
        onSelect(href.slice(1))
      }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  )
}

export const MapStyles = () => <style>{MAP_CSS}</style>
export const MapKey = ({ app = false }) => <div dangerouslySetInnerHTML={{ __html: mapKey(app) }} />

/** The number and colour that stand for a flow everywhere. */
export function FlowDot({ index, className }: { index: number; className?: string }) {
  return (
    <span role="img" aria-label={`Flow ${index + 1}`} style={{ backgroundColor: LINES[index % LINES.length] }}
      className={cn('inline-grid size-5.5 shrink-0 place-items-center rounded-full text-xs font-bold text-white', className)}>{index + 1}</span>
  )
}
