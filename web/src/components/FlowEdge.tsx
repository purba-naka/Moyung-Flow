import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, type EdgeProps } from '@xyflow/react'

/**
 * Step edge whose label sits on the last straight stretch before the target handle. The default
 * label sits at the middle, which is exactly where edges leaving the same node split apart, so
 * labels of sibling edges pile up on the junction. The junction is moved close to the source
 * (stepPosition) to leave that stretch long enough for the label.
 */
export function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, label, markerEnd, style }: EdgeProps) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 12, stepPosition: 0.22 })
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      {label != null && label !== '' && (
        <EdgeLabelRenderer>
          <div className="edge-label nodrag nopan" style={{ transform: `translate(-100%, -50%) translate(${targetX - 12}px, ${targetY}px)` }}>
            {label}
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  )
}
