import { useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'

export type ChartPoint = { date: string; generation: number | null; distribution: number | null }
export type ChartUnits = { generation: string; distribution: string }

const SERIES = [['generation', 'التوليد'], ['distribution', 'التوزيع']] as const
const dayFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const longDayFormat = new Intl.DateTimeFormat('ar-EG-u-nu-latn-ca-gregory', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
export const chartDay = (date: string, long = false) => (long ? longDayFormat : dayFormat).format(new Date(`${date}T12:00:00Z`))
export const chartNumber = (value: number | null | undefined) => value == null ? '—' : value.toLocaleString('en-US', { maximumFractionDigits: 1 })

/** The width of an element, followed as it resizes, so the drawing uses real pixels. */
function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    setWidth(element.clientWidth)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}

/** A smooth line that never overshoots its points (monotone cubic). */
function smoothPath(points: Array<[number, number]>): string {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1])
  const at = (list: number[], i: number) => list[i] ?? 0
  const n = points.length
  let d = `M${at(xs, 0)},${at(ys, 0)}`
  if (n < 2) return d
  const dx = xs.slice(1).map((value, i) => value - at(xs, i) || 1)
  const slope = ys.slice(1).map((value, i) => (value - at(ys, i)) / at(dx, i))
  const tangent = xs.map((_, i) => {
    if (i === 0) return at(slope, 0)
    if (i === n - 1) return at(slope, n - 2)
    const [s0, s1, d0, d1] = [at(slope, i - 1), at(slope, i), at(dx, i - 1), at(dx, i)]
    return s0 * s1 <= 0 ? 0 : 3 * (d0 + d1) / ((2 * d1 + d0) / s0 + (d1 + 2 * d0) / s1)
  })
  for (let i = 0; i < n - 1; i++) {
    const third = at(dx, i) / 3
    d += ` C${at(xs, i) + third},${at(ys, i) + at(tangent, i) * third} ${at(xs, i + 1) - third},${at(ys, i + 1) - at(tangent, i + 1) * third} ${at(xs, i + 1)},${at(ys, i + 1)}`
  }
  return d
}

/** Runs of days that have a value: a missing report breaks the line instead of drawing it at zero. */
function runs(values: Array<number | null>) {
  const out: number[][] = []
  values.forEach((value, index) => {
    if (value === null) return
    const last = out[out.length - 1]
    if (last && last[last.length - 1] === index - 1) last.push(index)
    else out.push([index])
  })
  return out
}

const niceMax = (value: number) => {
  if (value <= 0) return 1
  const step = 10 ** Math.floor(Math.log10(value))
  return Math.ceil(value / step * 2) / 2 * step
}

/**
 * Generation and distribution over days, as soft filled lines.
 * `compact` is the card's small drawing; otherwise it is the full chart with a scale, dates and a hover note.
 */
export function OpsChart({ points, units, compact = false, height = compact ? 64 : 240 }: {
  points: ChartPoint[]; units: ChartUnits; compact?: boolean; height?: number
}) {
  const [box, width] = useWidth<HTMLDivElement>()
  const [active, setActive] = useState<number | null>(null)
  const id = useId().replace(/:/g, '')
  const n = points.length
  // Two different units cannot share a scale; the same unit should, so the lines can be compared.
  const shared = units.generation === units.distribution
  const maxOf = (key: 'generation' | 'distribution') => Math.max(0, ...points.map(point => point[key] ?? 0))
  const sharedMax = niceMax(Math.max(maxOf('generation'), maxOf('distribution')))
  const top = compact ? 6 : 14, bottom = compact ? 4 : 26
  const side = compact ? 2 : 44
  const plotWidth = Math.max(1, width - side - (compact ? 2 : 8))
  const plotHeight = Math.max(1, height - top - bottom)
  const x = (index: number) => side + (n <= 1 ? plotWidth / 2 : index / (n - 1) * plotWidth)
  const scale = (key: 'generation' | 'distribution') => {
    const max = shared ? sharedMax : niceMax(maxOf(key))
    return (value: number) => top + plotHeight - value / max * plotHeight
  }

  const pick = (event: PointerEvent<HTMLDivElement>) => {
    if (n === 0) return
    const rect = event.currentTarget.getBoundingClientRect()
    const ratio = (event.clientX - rect.left - side) / plotWidth
    setActive(Math.max(0, Math.min(n - 1, Math.round(ratio * (n - 1)))))
  }
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    const move = { ArrowRight: 1, ArrowLeft: -1, Home: -n, End: n }[event.key]
    if (move === undefined) return
    event.preventDefault()
    setActive(current => Math.max(0, Math.min(n - 1, (current ?? n - 1) + move)))
  }

  const ticks = shared && !compact ? [0, .5, 1].map(part => sharedMax * part) : []
  const dateTicks = compact || n < 2 ? [] : [0, Math.floor((n - 1) / 2), n - 1]
  const point = active === null ? null : points[active] ?? null
  const tipFlip = active !== null && x(active) > width / 2
  const summary = `${SERIES.map(([key, label]) => `${label}: آخر قيمة ${chartNumber([...points].reverse().find(p => p[key] !== null)?.[key])} ${units[key]}`).join('، ')}`

  return <div className="nx-gm-chart" data-compact={compact || undefined} ref={box} dir="ltr" style={{ height }}
    role={compact ? 'img' : 'group'} aria-label={compact ? `آخر ${n} يوماً · ${summary}` : `رسم التوليد والتوزيع · ${summary}`}
    tabIndex={compact ? undefined : 0} onPointerMove={compact ? undefined : pick} onPointerLeave={compact ? undefined : () => setActive(null)}
    onKeyDown={compact ? undefined : step} onBlur={compact ? undefined : () => setActive(null)}>
    {width > 0 && <svg width="100%" height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true" style={{ display: 'block' }}>
      <defs>{SERIES.map(([key]) => <linearGradient key={key} id={`${id}-${key}`} x1="0" x2="0" y1="0" y2="1">
        <stop offset="0" className="nx-gm-chart-stop" data-series={key} stopOpacity={compact ? .26 : .22} />
        <stop offset="1" className="nx-gm-chart-stop" data-series={key} stopOpacity="0" />
      </linearGradient>)}</defs>
      {ticks.map(tick => <g key={tick} className="nx-gm-chart-grid">
        <line x1={side} x2={side + plotWidth} y1={scale('generation')(tick)} y2={scale('generation')(tick)} />
        <text x={side - 8} y={scale('generation')(tick)} dy="0.35em" textAnchor="end">{chartNumber(tick)}</text>
      </g>)}
      {!compact && !shared && <line className="nx-gm-chart-grid" x1={side} x2={side + plotWidth} y1={top + plotHeight} y2={top + plotHeight} />}
      {SERIES.map(([key]) => {
        const y = scale(key)
        return <g key={key} className="nx-gm-chart-series" data-series={key}>
          {runs(points.map(p => p[key])).map(run => {
            const coords = run.map(index => [x(index), y(points[index]?.[key] ?? 0)] as [number, number])
            const line = smoothPath(coords)
            const [first, last] = [coords[0] ?? [0, 0], coords[coords.length - 1] ?? [0, 0]]
            const area = `${line} L${last[0]},${top + plotHeight} L${first[0]},${top + plotHeight} Z`
            return <g key={run[0]}>
              <path d={area} fill={`url(#${id}-${key})`} stroke="none" />
              <path d={line} fill="none" className="nx-gm-chart-line" />
              {coords.length === 1 && <circle cx={first[0]} cy={first[1]} r={2.5} className="nx-gm-chart-dot" />}
            </g>
          })}
          {compact && (() => {
            const last = points.findLastIndex(p => p[key] !== null)
            return last >= 0 ? <circle cx={x(last)} cy={y(points[last]?.[key] ?? 0)} r={3} className="nx-gm-chart-dot" /> : null
          })()}
          {point && point[key] !== null && <circle cx={x(active!)} cy={y(point[key]!)} r={4.5} className="nx-gm-chart-dot" data-active />}
        </g>
      })}
      {point && <line className="nx-gm-chart-cursor" x1={x(active!)} x2={x(active!)} y1={top} y2={top + plotHeight} />}
      {dateTicks.map((index, k) => <text key={index} className="nx-gm-chart-date" x={x(index)} y={height - 6}
        textAnchor={k === 0 ? 'start' : k === dateTicks.length - 1 ? 'end' : 'middle'}>{chartDay(points[index]?.date ?? '')}</text>)}
    </svg>}
    {point && <div className="nx-gm-chart-tip" dir="rtl" role="status" data-flip={tipFlip || undefined} style={{ left: x(active!) }}>
      <b>{chartDay(point.date, true)}</b>
      {SERIES.map(([key, label]) => <span key={key} data-series={key}><i />{label} <b className="num">{chartNumber(point[key])}</b> <small>{point[key] === null ? 'لم يُسجَّل' : units[key]}</small></span>)}
    </div>}
  </div>
}

export function ChartLegend({ units }: { units: ChartUnits }) {
  return <span className="nx-gm-chart-legend">
    {SERIES.map(([key, label]) => <span key={key} data-series={key}><i />{label}{units[key] && <small> · {units[key]}</small>}</span>)}
  </span>
}
