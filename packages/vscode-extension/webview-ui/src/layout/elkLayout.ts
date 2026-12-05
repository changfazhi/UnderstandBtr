import ELK from 'elkjs/lib/elk.bundled.js';
import { MarkerType, Position, type Edge, type Node } from '@xyflow/react';
import type { ArchEdge, ArchNode, DiffStatus, EdgeFlowType } from '@arch-swarm/core/browser';

export const NODE_WIDTH = 280;
export const NODE_HEIGHT = 152;

export type QuizNodeVisualState = 'selected' | 'correct' | 'wrong' | 'missed';

export interface ArchFlowNodeData extends Record<string, unknown> {
  archNode: ArchNode;
  hasChildren: boolean;
  childCount: number;
  isSelected: boolean;
  quizStepNumber?: number;
  quizState?: QuizNodeVisualState;
  masteryPercent?: number;
  diffStatus?: DiffStatus;
}

export type ArchFlowNode = Node<ArchFlowNodeData, 'archNode'>;

export interface ArchFlowEdgeData extends Record<string, unknown> {
  archEdge: ArchEdge;
  diffStatus?: DiffStatus;
}

export type ArchFlowEdge = Edge<ArchFlowEdgeData>;

const elk = new ELK();

const FLOW_TYPE_COLORS: Record<EdgeFlowType, string> = {
  request: '#60a5fa',
  data: '#34d399',
  event: '#fbbf24',
  import: '#a78bfa'
};

export function getFlowTypeColor(flowType: EdgeFlowType): string {
  return FLOW_TYPE_COLORS[flowType] ?? '#94a3b8';
}

export function getDiffEdgeStyle(status: DiffStatus): {
  stroke: string;
  strokeDasharray?: string;
  opacity: number;
  strokeWidth: number;
} {
  switch (status) {
    case 'added':
      return { stroke: '#22c55e', opacity: 0.95, strokeWidth: 2.25 };
    case 'modified':
      return { stroke: '#f59e0b', opacity: 0.95, strokeWidth: 2.25 };
    case 'removed':
      return { stroke: '#ef4444', strokeDasharray: '6 4', opacity: 0.9, strokeWidth: 2 };
    case 'unchanged':
    default:
      return { stroke: '#64748b', opacity: 0.35, strokeWidth: 1.5 };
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
      'elk.spacing.nodeNode': '48',
      'elk.layered.spacing.nodeNodeBetweenLayers': '96',
      'elk.layered.spacing.edgeNodeBetweenLayers': '36',
      'elk.layered.nodePlacement.strategy': 'NETWORK_SIMPLEX',
      'elk.padding': '[top=24,left=24,bottom=24,right=24]'
    },
    children: visibleNodes.map((node) => ({
      id: node.id,
      width: NODE_WIDTH,
      height: NODE_HEIGHT
    })),
    edges: validEdges.map((edge) => ({
      id: edge.id,
      sources: [edge.source],
      targets: [edge.target]
    }))
  };

  const positionMap = new Map<string, { x: number; y: number }>();

  try {
    const layouted = await elk.layout(elkGraph);
    for (const child of layouted.children ?? []) {
      positionMap.set(child.id, {
        x: child.x ?? 0,
        y: child.y ?? 0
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

  const flowEdges: ArchFlowEdge[] = validEdges.map((archEdge) => {
    const diffStatus = edgeDiffStatusMap?.get(archEdge.id);
    const baseColor = getFlowTypeColor(archEdge.flowType);
    const isConnectedToSelectedNode =
      selectedNodeId !== null &&
      (archEdge.source === selectedNodeId || archEdge.target === selectedNodeId);
    const isSelectedEdge = archEdge.id === selectedEdgeId;
    const isHighlighted = isSelectedEdge || isConnectedToSelectedNode;
    const isDimmed = (selectedNodeId !== null || selectedEdgeId !== null) && !isHighlighted;

    let stroke = isHighlighted ? '#93c5fd' : baseColor;
    let strokeWidth = isHighlighted ? 2.5 : 1.75;
    let opacity = isDimmed ? 0.25 : 0.95;
    let strokeDasharray: string | undefined;

    if (diffStatus) {
      const diffStyle = getDiffEdgeStyle(diffStatus);
      stroke = isHighlighted ? '#93c5fd' : diffStyle.stroke;
      strokeWidth = isHighlighted ? 2.75 : diffStyle.strokeWidth;
      opacity = isHighlighted ? 1 : diffStyle.opacity;
      strokeDasharray = diffStyle.strokeDasharray;
    }

    return {
      id: archEdge.id,
      source: archEdge.source,
      target: archEdge.target,
      type: 'smoothstep',
      label: archEdge.label,
      animated: isHighlighted || diffStatus === 'added',
      markerEnd: {
        type: MarkerType.ArrowClosed,
        color: stroke,
        width: 18,
        height: 18
      },
      style: {
        stroke,
        strokeWidth,
        opacity,
        strokeDasharray
      },
      labelStyle: {
        fill: isHighlighted ? '#ffffff' : '#cbd5e1',
        fontWeight: isHighlighted ? 600 : 400,
        fontSize: 11,
        opacity: diffStatus === 'unchanged' && !isHighlighted ? 0.45 : isDimmed ? 0.35 : 1
      },
      labelBgStyle: {
        fill: '#161b22',
        fillOpacity: isDimmed ? 0.45 : 0.92
      },
      labelBgPadding: [6, 3],
      labelBgBorderRadius: 4,
      data: {
        archEdge,
        diffStatus
      }
    };
  });

  return { nodes: flowNodes, edges: flowEdges };
}
