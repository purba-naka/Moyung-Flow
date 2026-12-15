import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react'

/**
 * Step edge whose label sits on the last straight stretch before the target handle. The default
 * label sits at the middle, which is exactly where edges leaving the same node split apart, so
 * labels of sibling edges pile up on the junction. The junction is moved close to the source
 * (stepPosition) to leave that stretch long enough for the label.
 * The arrow head is drawn here (not a marker) so CSS can recolour it with the path (lineage, blocked).
 */
export function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, style }: EdgeProps) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 12, stepPosition: 0.22 })
  const tip = targetX - 4
  return (
    <>
      <BaseEdge id={id} path={path} style={style} />
      <path className="edge-arrow" d={`M${tip - 7},${targetY - 4} L${tip},${targetY} L${tip - 7},${targetY + 4} Z`} aria-hidden />
      {label != null && label !== '' && (
        <EdgeLabelRenderer>
          <div className="edge-label nodrag nopan" style={{ transform: `translate(-100%, -50%) translate(${targetX - 16}px, ${targetY}px)` }}>
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
