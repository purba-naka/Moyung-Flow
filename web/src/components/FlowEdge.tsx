import { BaseEdge, getSmoothStepPath, type EdgeProps } from '@xyflow/react'

/**
 * A ruled line from a table to what reads it. It carries no label: the row count is on the sheet it
 * leaves. The arrow head is drawn here (not a marker) so CSS can recolour it with the path.
 */
export function FlowEdge({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, style }: EdgeProps) {
  const [path] = getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: 14 })
  return (
    <>
      <BaseEdge id={id} path={path} style={style} />
      <path className="edge-arrow" d={`M${targetX - 7},${targetY - 4} L${targetX},${targetY} L${targetX - 7},${targetY + 4} Z`} aria-hidden />
    </>
  )
}
