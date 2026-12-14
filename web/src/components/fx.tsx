/*
 * Motion primitives inspired by React Bits (CountUp, SpotlightCard, BlurText, Aurora) and
 * Watermelon UI (continuous tabs). Kept tiny and dependency-light (motion only, no WebGL);
 * every effect respects prefers-reduced-motion.
 */
import { animate, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, type HTMLAttributes, type ReactNode } from 'react'
import { cn } from '@/utils'

/** Number that eases up to `to` (React Bits "Count Up"). The DOM always holds the final text;
 * the animation only rewrites it on screen, so tests and screen readers see the real value. */
export function CountUp({ to, className, format = fmtId }: { to: number; className?: string; format?: (n: number) => string }) {
  const ref = useRef<HTMLSpanElement>(null)
  const reduce = useReducedMotion()
  useEffect(() => {
    const el = ref.current
    if (!el || reduce || typeof IntersectionObserver === 'undefined' || !to) return
    const c = animate(0, to, { duration: 1.1, ease: [0.16, 1, 0.3, 1], onUpdate: (v) => { el.textContent = format(v) } })
    return () => { c.stop(); el.textContent = format(to) }
  }, [to, reduce, format])
  return <span ref={ref} className={cn('tabular-nums', className)}>{format(to)}</span>
}

const fmtId = (n: number) => Math.round(n).toLocaleString('id-ID')

/** Text that counts up when it is a plain integer (e.g. "1.234"); anything else renders as is. */
export function AnimatedValue({ value, className }: { value: string; className?: string }) {
  const n = /^\d[\d.]*$/.test(value) ? Number(value.replace(/\./g, '')) : NaN
  if (Number.isFinite(n) && fmtId(n) === value) return <CountUp to={n} className={className} />
  return <span className={className}>{value}</span>
}

/** Words blur-and-rise into place (React Bits "Blur Text"). */
export function BlurText({ text, className, delay = 0 }: { text: string; className?: string; delay?: number }) {
  const reduce = useReducedMotion()
  const words = text.split(' ')
  return (
    <span className={className}>
      <span className="sr-only">{text}</span>
      {words.map((w, i) => (
        <motion.span
          key={i}
          aria-hidden
          className="inline-block whitespace-pre"
          initial={reduce ? false : { opacity: 0, y: 8, filter: 'blur(8px)' }}
          animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
          transition={{ duration: 0.5, delay: delay + i * 0.06, ease: [0.16, 1, 0.3, 1] }}
        >
          {w}{i < words.length - 1 ? ' ' : ''}
        </motion.span>
      ))}
    </span>
  )
}

/** Card with a soft light that follows the pointer (React Bits "Spotlight Card"). */
export function SpotlightCard({ className, children, ...rest }: HTMLAttributes<HTMLDivElement>) {
  const ref = useRef<HTMLDivElement>(null)
  const onMove = (e: React.PointerEvent) => {
    const el = ref.current
    if (!el) return
    const r = el.getBoundingClientRect()
    el.style.setProperty('--mx', `${e.clientX - r.left}px`)
    el.style.setProperty('--my', `${e.clientY - r.top}px`)
  }
  return (
    <div ref={ref} onPointerMove={onMove} className={cn('spotlight relative overflow-hidden rounded-xl border bg-surface shadow-[var(--shadow-card)]', className)} {...rest}>
      {children}
    </div>
  )
}

/** Drifting colour blobs behind a hero; pure CSS, pauses with reduced motion. */
export function Aurora({ className }: { className?: string }) {
  return (
    <div className={cn('pointer-events-none absolute inset-0 overflow-hidden', className)} aria-hidden>
      <div className="aurora-blob aurora-a" />
      <div className="aurora-blob aurora-b" />
      <div className="aurora-blob aurora-c" />
      <div className="absolute inset-0 bg-[radial-gradient(var(--grid-dot)_1px,transparent_1px)] [background-size:22px_22px] [mask-image:linear-gradient(to_bottom,black,transparent)]" />
    </div>
  )
}

/** Children fade/slide in one after another. */
export function Stagger({ children, className, as = 'div' }: { children: ReactNode; className?: string; as?: 'div' | 'tbody' | 'ul' }) {
  const reduce = useReducedMotion()
  const C = motion[as] as typeof motion.div
  return (
    <C className={className} initial={reduce ? false : 'hidden'} animate="show" variants={{ show: { transition: { staggerChildren: 0.045 } } }}>
      {children}
    </C>
  )
}

export const staggerItem = {
  hidden: { opacity: 0, y: 6 },
  show: { opacity: 1, y: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } },
} as const

/** Content enter animation for page/tab switches. */
export function FadeIn({ children, className, k }: { children: ReactNode; className?: string; k?: string }) {
  const reduce = useReducedMotion()
  return (
    <motion.div key={k} className={className} initial={reduce ? false : { opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25, ease: 'easeOut' }}>
      {children}
    </motion.div>
  )
}

/** Selected-row background that glides between items of a list (Watermelon-style). Parent must be `relative`. */
export function SelHighlight({ id }: { id: string }) {
  return <motion.span layoutId={id} className="absolute inset-0 -z-10 rounded-lg border bg-raised shadow-[var(--shadow-card)]" transition={{ type: 'spring', stiffness: 500, damping: 40 }} aria-hidden />
}
