import { BaseEdge, EdgeLabelRenderer, getSmoothStepPath, useInternalNode, type EdgeProps } from '@xyflow/react';
import type { ArchFlowEdge, Point } from '../layout/elkLayout';
import { EDGE_LABEL_MAX_WIDTH } from '../layout/elkLayout';

const CORNER_RADIUS = 10;

/** Orthogonal polyline with rounded corners through ELK's bend points. */
function roundedPath(points: Point[]): string {
  if (points.length < 2) return '';
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const inLen = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const outLen = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(CORNER_RADIUS, inLen / 2, outLen / 2);
    if (r < 0.5) {
      d += ` L ${cur.x} ${cur.y}`;
      continue;
    }
    const before = { x: cur.x - ((cur.x - prev.x) / inLen) * r, y: cur.y - ((cur.y - prev.y) / inLen) * r };
    const after = { x: cur.x + ((next.x - cur.x) / outLen) * r, y: cur.y + ((next.y - cur.y) / outLen) * r };
    d += ` L ${before.x} ${before.y} Q ${cur.x} ${cur.y} ${after.x} ${after.y}`;
  }
  const last = points[points.length - 1];
  return `${d} L ${last.x} ${last.y}`;
}

function samePos(a: Point | undefined, b: Point | undefined): boolean {
  return !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
}

/**
 * Draws an edge along the route ELK computed (labels sit in the slots ELK reserved, so they never
 * end up under a card). If either card has been dragged since layout, falls back to a smooth-step
 * path between the handles so the edge still follows the cards.
 */
export function RoutedEdge(props: EdgeProps<ArchFlowEdge>) {
  const {
    id,
    source,
    target,
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    data,
    label,
    labelStyle,
    labelBgStyle,
    markerEnd,
    style,
    interactionWidth
  } = props;
  const sourceNode = useInternalNode(source);
  const targetNode = useInternalNode(target);
  const route = data?.route;

  const routeIsCurrent =
    !!route &&
    samePos(route.sourcePos, sourceNode?.internals.positionAbsolute) &&
    samePos(route.targetPos, targetNode?.internals.positionAbsolute);

  let path: string;
  let labelX: number;
  let labelY: number;
  let ends: [Point, Point];
  if (routeIsCurrent && route) {
    path = roundedPath(route.points);
    ends = [route.points[0], route.points[route.points.length - 1]];
    const mid = route.points[Math.floor((route.points.length - 1) / 2)];
    labelX = route.labelCenter?.x ?? mid.x;
    labelY = route.labelCenter?.y ?? mid.y;
  } else {
    [path, labelX, labelY] = getSmoothStepPath({
      sourceX,
      sourceY,
      targetX,
      targetY,
      sourcePosition,
      targetPosition,
      borderRadius: CORNER_RADIUS
    });
    ends = [
      { x: sourceX, y: sourceY },
      { x: targetX, y: targetY }
    ];
  }
  const lineColor = (style?.stroke as string | undefined) ?? '#6b7380';

  const textStyle = (labelStyle ?? {}) as Record<string, string | number | undefined>;
  const bgStyle = (labelBgStyle ?? {}) as Record<string, string | number | undefined>;

  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} interactionWidth={interactionWidth ?? 16} />
      {data?.highlighted &&
        ends.map((p, i) => (
          // Interchange: where a lit line meets a station
          <circle
            key={i}
            className="interchange-dot"
            cx={p.x}
            cy={p.y}
            r={5.5}
            fill="#ffffff"
            stroke={lineColor}
            strokeWidth={3}
          />
        ))}
      {label ? (
        <EdgeLabelRenderer>
          <div
            className="routed-edge-label nodrag nopan"
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
              maxWidth: EDGE_LABEL_MAX_WIDTH + 16,
              color: textStyle.fill as string | undefined,
              fontWeight: textStyle.fontWeight as number | undefined,
              opacity: textStyle.opacity as number | undefined,
              background: (bgStyle.fill as string | undefined) ?? undefined
            }}
          >
            {label}
          </div>
        </EdgeLabelRenderer>
      ) : null}
    </>
  );
}
