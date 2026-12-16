import { forwardRef, type ComponentProps } from 'react'
import { cn } from '@/utils'
import { Tip } from '@/components/tip'
import { StatusIcon } from './icons'
import { STATUS_LABEL } from './meta'
import type { FlowNodeStatus } from './types'

/**
 * The one node shell. Every node type shares radius, border, padding and height; the type is told
 * apart by its icon only. Status is drawn as an outcome (border tone and icon), never as identity.
 */
type BaseNodeProps = ComponentProps<'div'> & {
  status: FlowNodeStatus
  density: 'compact' | 'detailed'
  selected?: boolean
  dim?: boolean
  rel?: 'up' | 'down'
}

export const BaseNode = forwardRef<HTMLDivElement, BaseNodeProps>(function BaseNode(
  { status, density, selected, dim, rel, className, children, ...rest }, ref,
) {
  return (
    <div
      ref={ref}
      className={cn('fnode', density, `st-${status}`, selected && 'sel', dim && !selected && 'st-dim', rel && `r-${rel}`, className)}
      {...rest}
    >
      {children}
    </div>
  )
})

/** Status as a small icon with a name and a tooltip. Colour is never the only carrier. */
export function NodeStatusIndicator({ status }: { status: FlowNodeStatus }) {
  const label = STATUS_LABEL[status]
  return (
    <Tip content={label}>
      <span className="nstatus" role="img" aria-label={label}>
        <StatusIcon status={status} />
      </span>
    </Tip>
  )
}
