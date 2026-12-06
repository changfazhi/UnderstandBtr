import ELK from 'elkjs/lib/elk.bundled.js';
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react';
import type { ArchEdge, ArchNode, DiffStatus, EdgeFlowType, NodeKind } from '@arch-swarm/core/browser';

export const NODE_WIDTH = 280;
/** Cards are rendered at exactly this size, so ELK's routes and label slots match what's drawn. */
export const NODE_HEIGHT = 172;

/** Edge labels wrap at this width (px) in the diagram; ELK reserves room for them. */
export const EDGE_LABEL_MAX_WIDTH = 180;
const EDGE_LABEL_FONT_PX = 11;
const EDGE_LABEL_LINE_PX = 15;
const EDGE_LABEL_PAD_X = 8;
const EDGE_LABEL_PAD_Y = 4;

export interface Point {
  x: number;
  y: number;
}

/** ELK's route for one edge, valid while both end nodes stay where ELK put them. */
export interface EdgeRoute {
  points: Point[];
  labelCenter?: Point;
  labelWidth?: number;
  sourcePos: Point;
  targetPos: Point;
}

/** Rough text width for an 11px UI font (no DOM measuring during layout). */
function estimateTextWidth(text: string): number {
  let w = 0;
  for (const ch of text) {
    w += /[A-Z]/.test(ch) ? 7.2 : /[il.,:;'|!]/.test(ch) ? 3.2 : /[mw]/.test(ch) ? 8.6 : /\s/.test(ch) ? 3.1 : 6.1;
  }
  return w * (EDGE_LABEL_FONT_PX / 11);
}

export function estimateEdgeLabelSize(text: string): { width: number; height: number } {
  const raw = estimateTextWidth(text);
  const lines = Math.max(1, Math.ceil(raw / EDGE_LABEL_MAX_WIDTH));
  return {
    width: Math.ceil(Math.min(raw, EDGE_LABEL_MAX_WIDTH) + EDGE_LABEL_PAD_X * 2),
    height: lines * EDGE_LABEL_LINE_PX + EDGE_LABEL_PAD_Y * 2
  };
}

export type QuizNodeVisualState = 'selected' | 'correct' | 'wrong' | 'missed';

export interface ArchFlowNodeData extends Record<string, unknown> {
  archNode: ArchNode;
  hasChildren: boolean;
  childCount: number;
  isSelected: boolean;
  /** Another station is selected and this one is not on its lines */
  isDimmed?: boolean;
  quizStepNumber?: number;
  quizState?: QuizNodeVisualState;
  masteryPercent?: number;
  diffStatus?: DiffStatus;
}

export type ArchFlowNode = Node<ArchFlowNodeData, 'archNode'>;

export interface ArchFlowEdgeData extends Record<string, unknown> {
  archEdge: ArchEdge;
  diffStatus?: DiffStatus;
  route?: EdgeRoute;
  /** Kind of the station the route leaves from: the route takes that line's colour */
  sourceKind?: NodeKind;
  /** On a lit line (selected station or selected route): draw interchange dots */
  highlighted?: boolean;
}

export type ArchFlowEdge = Edge<ArchFlowEdgeData>;

const elk = new ELK();

/**
 * Transit-line colour for each node kind. Station panels carry it in their header strip and
 * every route leaving a station is drawn in it. Each is dark enough for white text (data uses ink).
 */
export const KIND_LINE_COLORS: Record<NodeKind, string> = {
  ui: '#1f5fd1',
  api: '#d7262d',
  service: '#0e7c3e',
  data: '#e8a600',
  infra: '#c2500a',
  shared: '#7e35a8'
};

export const KIND_LABELS: Record<NodeKind, string> = {
  ui: 'UI',
  api: 'API',
  service: 'Service',
  data: 'Data',
  infra: 'Infra',
  shared: 'Shared'
};

/** Flow type is shown by line style, so colour stays free for the line (kind). */
export const FLOW_TYPE_DASH: Record<EdgeFlowType, string | undefined> = {
  request: undefined,
  data: undefined,
  event: '9 6',
  import: '1 7'
};

const FADED_LINE = '#c3c8d0';
const LIT_WIDTH = 5;
const BASE_WIDTH = 3.5;

export function getKindLineColor(kind: NodeKind | undefined): string {
  return (kind && KIND_LINE_COLORS[kind]) ?? '#6b7380';
}

/** @deprecated kept for callers outside the canvas; routes are coloured by kind now */
export function getFlowTypeColor(_flowType: EdgeFlowType): string {
  return '#6b7380';
}

export interface EdgeVisual {
  style: { stroke: string; strokeWidth: number; opacity: number; strokeDasharray?: string; strokeLinecap: 'round' };
  markerColor: string;
  labelStyle: Record<string, string | number>;
  labelBgStyle: Record<string, string | number>;
  animated: boolean;
}

/** One place that decides how a route looks: line colour, flow style, lit / faded, diff state. */
export function computeEdgeVisual(args: {
  sourceKind?: NodeKind;
  flowType: EdgeFlowType;
  diffStatus?: DiffStatus;
  isHighlighted: boolean;
  isDimmed: boolean;
}): EdgeVisual {
  const { sourceKind, flowType, diffStatus, isHighlighted, isDimmed } = args;
  let stroke = isDimmed ? FADED_LINE : getKindLineColor(sourceKind);
  let strokeWidth = isHighlighted ? LIT_WIDTH : BASE_WIDTH;
  let opacity = 1;
  let strokeDasharray = FLOW_TYPE_DASH[flowType];

  if (diffStatus) {
    const diffStyle = getDiffEdgeStyle(diffStatus);
    stroke = isDimmed ? FADED_LINE : diffStyle.stroke;
    strokeWidth = isHighlighted ? LIT_WIDTH : diffStyle.strokeWidth + 1;
    opacity = isHighlighted ? 1 : diffStyle.opacity;
    strokeDasharray = diffStyle.strokeDasharray ?? strokeDasharray;
  }

  return {
    style: { stroke, strokeWidth, opacity, strokeDasharray, strokeLinecap: 'round' },
    markerColor: stroke,
    labelStyle: {
      fill: '#14171c',
      fontWeight: isHighlighted ? 700 : 600,
      fontSize: 11,
      opacity: isDimmed ? 0.35 : diffStatus === 'unchanged' && !isHighlighted ? 0.55 : 1
    },
    labelBgStyle: { fill: '#eceef1', fillOpacity: 1 },
    animated: false
  };
}

export function getDiffEdgeStyle(status: DiffStatus): {
  stroke: string;
  strokeDasharray?: string;
  opacity: number;
  strokeWidth: number;
} {
  switch (status) {
    case 'added':
      return { stroke: '#0e7c3e', opacity: 1, strokeWidth: 3 };
    case 'modified':
      return { stroke: '#b97800', opacity: 1, strokeWidth: 3 };
    case 'removed':
      return { stroke: '#c81e26', strokeDasharray: '6 5', opacity: 0.9, strokeWidth: 2.5 };
    case 'unchanged':
    default:
      return { stroke: '#9aa2ae', opacity: 0.55, strokeWidth: 2.5 };
  }
}

export interface LayoutResult {
  nodes: ArchFlowNode[];
  edges: ArchFlowEdge[];
}

export async function layoutArchGraph(
  visibleNodes: ArchNode[],
  visibleEdges: ArchEdge[],
  childCountByParentId: Map<string, number>,
  selectedNodeId: string | null,
  selectedEdgeId: string | null,
  nodeDiffStatusMap?: Map<string, DiffStatus>,
  edgeDiffStatusMap?: Map<string, DiffStatus>
): Promise<LayoutResult> {
  const visibleNodeIds = new Set(visibleNodes.map((n) => n.id));
  const validEdges = visibleEdges.filter(
    (edge) => visibleNodeIds.has(edge.source) && visibleNodeIds.has(edge.target)
  );

  const elkGraph = {
    id: 'root',
    layoutOptions: {
      'elk.algorithm': 'layered',
      'elk.direction': 'RIGHT',
      'elk.edgeRouting': 'ORTHOGONAL',
      'elk.spacing.nodeNode': '56',
      'elk.layered.spacing.nodeNodeBetweenLayers': '120',
      'elk.layered.spacing.edgeNodeBetweenLayers': '32',
      'elk.spacing.edgeEdge': '18',
      'elk.layered.spacing.edgeEdgeBetweenLayers': '18',
      'elk.spacing.edgeNode': '24',
      'elk.spacing.edgeLabel': '6',
      // Labels become real layout objects: ELK leaves room for them between layers,
      // so a label can never sit under a card.
      'elk.edgeLabels.placement': 'CENTER',
      'elk.edgeLabels.inline': 'false',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.layered.mergeEdges': 'false',
      'elk.padding': '[top=32,left=32,bottom=32,right=32]'
    },
    children: visibleNodes.map((node) => ({
      id: node.id,
      width: NODE_WIDTH,
      height: NODE_HEIGHT
    })),
    edges: validEdges.map((edge) => {
      const size = estimateEdgeLabelSize(edge.label ?? '');
      return {
        id: edge.id,
        sources: [edge.source],
        targets: [edge.target],
        labels: edge.label ? [{ id: `${edge.id}__label`, text: edge.label, width: size.width, height: size.height }] : []
      };
    })
  };

  const positionMap = new Map<string, { x: number; y: number }>();
  const routeMap = new Map<string, Omit<EdgeRoute, 'sourcePos' | 'targetPos'>>();

  try {
    const layouted = await elk.layout(elkGraph);
    for (const child of layouted.children ?? []) {
      positionMap.set(child.id, {
        x: child.x ?? 0,
        y: child.y ?? 0
      });
    }
    for (const e of (layouted.edges ?? []) as Array<{
      id: string;
      sections?: Array<{ startPoint: Point; endPoint: Point; bendPoints?: Point[] }>;
      labels?: Array<{ x?: number; y?: number; width?: number; height?: number }>;
    }>) {
      const section = e.sections?.[0];
      if (!section) continue;
      const label = e.labels?.[0];
      routeMap.set(e.id, {
        points: [section.startPoint, ...(section.bendPoints ?? []), section.endPoint],
        ...(label && label.x !== undefined && label.y !== undefined
          ? {
              labelCenter: { x: label.x + (label.width ?? 0) / 2, y: label.y + (label.height ?? 0) / 2 },
              labelWidth: label.width
            }
          : {})
      });
    }
  } catch {
    visibleNodes.forEach((node, index) => {
      const col = index % 3;
      const row = Math.floor(index / 3);
      positionMap.set(node.id, {
        x: col * (NODE_WIDTH + 80),
        y: row * (NODE_HEIGHT + 64)
      });
    });
  }

  const flowNodes: ArchFlowNode[] = visibleNodes.map((archNode) => {
    const pos = positionMap.get(archNode.id) ?? { x: 0, y: 0 };
    const childCount = childCountByParentId.get(archNode.id) ?? 0;

    return {
      id: archNode.id,
      type: 'archNode',
      position: pos,
      sourcePosition: Position.Right,
      targetPosition: Position.Left,
      data: {
        archNode,
        hasChildren: childCount > 0,
        childCount,
        isSelected: archNode.id === selectedNodeId,
        diffStatus: nodeDiffStatusMap?.get(archNode.id)
      }
    };
  });

  const kindById = new Map(visibleNodes.map((n) => [n.id, n.kind]));

  const flowEdges: ArchFlowEdge[] = validEdges.map((archEdge) => {
    const diffStatus = edgeDiffStatusMap?.get(archEdge.id);
    const isConnectedToSelectedNode =
      selectedNodeId !== null &&
      (archEdge.source === selectedNodeId || archEdge.target === selectedNodeId);
    const isSelectedEdge = archEdge.id === selectedEdgeId;
    const isHighlighted = isSelectedEdge || isConnectedToSelectedNode;
    const isDimmed = (selectedNodeId !== null || selectedEdgeId !== null) && !isHighlighted;
    const sourceKind = kindById.get(archEdge.source);
    const visual = computeEdgeVisual({
      sourceKind,
      flowType: archEdge.flowType,
      diffStatus,
      isHighlighted,
      isDimmed
    });

    return {
      id: archEdge.id,
      source: archEdge.source,
      target: archEdge.target,
      type: 'routed',
      label: archEdge.label,
      animated: visual.animated,
      zIndex: isHighlighted ? 2 : isDimmed ? 0 : 1,
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: visual.markerColor,
        width: 14,
        height: 14
      },
      style: visual.style,
      labelStyle: visual.labelStyle,
      labelBgStyle: visual.labelBgStyle,
      data: {
        archEdge,
        diffStatus,
        sourceKind,
        highlighted: isHighlighted,
        ...(routeMap.has(archEdge.id)
          ? {
              route: {
                ...routeMap.get(archEdge.id)!,
                sourcePos: positionMap.get(archEdge.source) ?? { x: 0, y: 0 },
                targetPos: positionMap.get(archEdge.target) ?? { x: 0, y: 0 }
              }
            }
          : {})
      }
    };
  });

  return { nodes: flowNodes, edges: flowEdges };
}
