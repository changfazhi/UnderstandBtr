import { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Panel,
  Position,
  ReactFlow,
  useEdgesState,
  useNodesState,
  useReactFlow,
  type EdgeTypes,
  type NodeProps,
  type NodeTypes
} from '@xyflow/react';
import { RoutedEdge } from './RoutedEdge';
import type {
  ArchEdge,
  ArchNode,
  CodebaseGraph,
  DiffStatus,
  GraphDiff,
  QuizMasteryMap
} from '@arch-swarm/core/browser';
import {
  ChevronRight,
  FileCode2,
  Filter,
  GitCompareArrows,
  Layers,
  Lock,
  Maximize2,
  RefreshCw,
  Unlock,
  X
} from 'lucide-react';
import {
  getDiffEdgeStyle,
  getFlowTypeColor,
  layoutArchGraph,
  NODE_HEIGHT,
  NODE_WIDTH,
  type ArchFlowEdge,
  type ArchFlowNode,
  type QuizNodeVisualState
} from '../layout/elkLayout';

function getDiffBadgeSymbol(status: DiffStatus): string | null {
  switch (status) {
    case 'added':
      return '+';
    case 'modified':
      return '~';
    case 'removed':
      return '-';
    case 'unchanged':
    default:
      return null;
  }
}

function getMasteryTier(percent: number): 'high' | 'mid' | 'low' {
  if (percent >= 80) return 'high';
  if (percent >= 50) return 'mid';
  return 'low';
}

function ArchNodeCard({ data }: NodeProps<ArchFlowNode>) {
  const {
    archNode,
    hasChildren,
    childCount,
    isSelected,
    quizStepNumber,
    quizState,
    masteryPercent,
    diffStatus
  } = data;

  const isExploring = archNode.status === 'skeleton' || archNode.status === 'exploring';
  const diffSymbol = diffStatus ? getDiffBadgeSymbol(diffStatus) : null;
  const masteryTier = masteryPercent !== undefined ? getMasteryTier(masteryPercent) : null;

  const cardClasses = [
    'arch-node-card',
    isSelected ? 'selected' : '',
    isExploring ? 'exploring' : '',
    quizState ? `quiz-${quizState}` : '',
    diffStatus ? `diff-${diffStatus}` : '',
    masteryTier ? `mastery-${masteryTier}` : ''
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={cardClasses} style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}>
      <Handle type="target" position={Position.Left} className="arch-handle" />

      {quizStepNumber !== undefined && (
        <span className="quiz-step-badge" title={`Step ${quizStepNumber}`}>
          {quizStepNumber}
        </span>
      )}

      {diffSymbol && diffStatus && (
        <span className={`diff-corner-badge diff-badge-${diffStatus}`} title={`Status: ${diffStatus}`}>
          {diffSymbol}
        </span>
      )}

      <div className="arch-node-header">
        <span className={`kind-badge kind-${archNode.kind}`}>{archNode.kind}</span>
        <div className="arch-node-header-right">
          {masteryPercent !== undefined && masteryTier && (
            <span
              className={`mastery-pill mastery-pill-${masteryTier}`}
              title={`Quiz mastery: ${masteryPercent}%`}
            >
              {masteryPercent}%
            </span>
          )}
          {isExploring ? (
            <span className="exploring-badge" title="Agent is exploring this subsystem">
              <span className="pulse-dot" />
              Exploring...
            </span>
          ) : (
            <span className="anchor-count" title="Linked code anchors">
              <FileCode2 size={12} />
              {archNode.anchors.length}
            </span>
          )}
        </div>
      </div>

      <div className="arch-node-title">{archNode.label}</div>
      <div className="arch-node-summary">{archNode.summary}</div>

      {hasChildren && (
        <div className="arch-node-footer">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
            <Layers size={12} />
            Double-click to drill in ({childCount})
          </span>
          <ChevronRight size={13} />
        </div>
      )}

      <Handle type="source" position={Position.Right} className="arch-handle" />
    </div>
  );
}

const nodeTypes: NodeTypes = {
  archNode: ArchNodeCard
};

const edgeTypes: EdgeTypes = {
  routed: RoutedEdge
};

export interface QuizOverlayState {
  active: boolean;
  isTraceFlow: boolean;
  selectedNodeIds: string[];
  expectedNodeIds: string[];
  checked: boolean;
}

export interface ArchCanvasProps {
  graph: CodebaseGraph | null;
  graphDiff: GraphDiff | null;
  focusDiffChanges: boolean;
  onToggleFocusDiffChanges: () => void;
  onExitDiffMode: () => void;
  currentParentId: string | null;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  layoutFrozen: boolean;
  showMastery: boolean;
  masteryMap: QuizMasteryMap;
  quizOverlay: QuizOverlayState;
  onQuizNodeClick: (nodeId: string) => void;
  onToggleFreeze: () => void;
  onSelectNode: (node: ArchNode) => void;
  onSelectEdge: (edge: ArchEdge) => void;
  onClearSelection: () => void;
  onDrillIn: (parentId: string) => void;
  onNavigateRoot: () => void;
}

export function ArchCanvas({
  graph,
  graphDiff,
  focusDiffChanges,
  onToggleFocusDiffChanges,
  onExitDiffMode,
  currentParentId,
  selectedNodeId,
  selectedEdgeId,
  layoutFrozen,
  showMastery,
  masteryMap,
  quizOverlay,
  onQuizNodeClick,
  onToggleFreeze,
  onSelectNode,
  onSelectEdge,
  onClearSelection,
  onDrillIn,
  onNavigateRoot
}: ArchCanvasProps) {
  const [nodes, setNodes, onNodesChange] = useNodesState<ArchFlowNode>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<ArchFlowEdge>([]);
  const { fitView } = useReactFlow();

  // Build effective node & edge lists (either from active GraphDiff or active CodebaseGraph)
  const { allNodes, allEdges, nodeDiffStatusMap, edgeDiffStatusMap } = useMemo(() => {
    if (graphDiff) {
      const nMap = new Map<string, DiffStatus>();
      const eMap = new Map<string, DiffStatus>();
      const nList: ArchNode[] = [];
      const eList: ArchEdge[] = [];

      for (const nd of graphDiff.nodes) {
        nMap.set(nd.node.id, nd.status);
        nList.push(nd.node);
      }
      for (const ed of graphDiff.edges) {
        eMap.set(ed.edge.id, ed.status);
        eList.push(ed.edge);
      }
      return {
        allNodes: nList,
        allEdges: eList,
        nodeDiffStatusMap: nMap,
        edgeDiffStatusMap: eMap
      };
    }

    return {
      allNodes: graph?.nodes ?? [],
      allEdges: graph?.edges ?? [],
      nodeDiffStatusMap: undefined,
      edgeDiffStatusMap: undefined
    };
  }, [graph, graphDiff]);

  const childCountByParentId = useMemo(() => {
    const counts = new Map<string, number>();
    for (const node of allNodes) {
      if (node.level === 2 && node.parentId) {
        counts.set(node.parentId, (counts.get(node.parentId) ?? 0) + 1);
      }
    }
    return counts;
  }, [allNodes]);

  const currentParentNode = useMemo(() => {
    if (!currentParentId) return null;
    return allNodes.find((n) => n.id === currentParentId) ?? null;
  }, [allNodes, currentParentId]);

  const { visibleNodes, visibleEdges } = useMemo(() => {
    const levelNodes =
      currentParentId === null
        ? allNodes.filter((n) => n.level === 1)
        : allNodes.filter((n) => n.level === 2 && n.parentId === currentParentId);

    const levelIds = new Set(levelNodes.map((n) => n.id));
    const levelEdges = allEdges.filter((e) => levelIds.has(e.source) && levelIds.has(e.target));

    if (!graphDiff || !focusDiffChanges || !nodeDiffStatusMap) {
      return { visibleNodes: levelNodes, visibleEdges: levelEdges };
    }

    const keepIds = new Set<string>();
    for (const node of levelNodes) {
      const status = nodeDiffStatusMap.get(node.id);
      if (status && status !== 'unchanged') {
        keepIds.add(node.id);
      }
    }
    // Include 1-hop neighbors of changed nodes & endpoints of changed edges
    for (const edge of levelEdges) {
      const edgeStatus = edgeDiffStatusMap?.get(edge.id);
      const edgeChanged = edgeStatus && edgeStatus !== 'unchanged';
      if (edgeChanged || keepIds.has(edge.source) || keepIds.has(edge.target)) {
        keepIds.add(edge.source);
        keepIds.add(edge.target);
      }
    }

    if (keepIds.size === 0) {
      return { visibleNodes: levelNodes, visibleEdges: levelEdges };
    }

    const filteredNodes = levelNodes.filter((n) => keepIds.has(n.id));
    const filteredEdges = levelEdges.filter((e) => keepIds.has(e.source) && keepIds.has(e.target));
    return { visibleNodes: filteredNodes, visibleEdges: filteredEdges };
  }, [allNodes, allEdges, currentParentId, graphDiff, focusDiffChanges, nodeDiffStatusMap, edgeDiffStatusMap]);

  const decorateNodeData = useCallback(
    (node: ArchFlowNode): ArchFlowNode => {
      const id = node.id;
      const isSelected = !quizOverlay.active && id === selectedNodeId;
      const diffStatus = nodeDiffStatusMap?.get(id);

      let masteryPercent: number | undefined;
      if (showMastery) {
        const entry = masteryMap[id];
        if (entry && entry.total > 0) {
          masteryPercent = Math.round((entry.correct / entry.total) * 100);
        }
      }

      let quizStepNumber: number | undefined;
      let quizState: QuizNodeVisualState | undefined;

      if (quizOverlay.active) {
        const selectedIdx = quizOverlay.selectedNodeIds.indexOf(id);
        const isExpected = quizOverlay.expectedNodeIds.includes(id);

        if (quizOverlay.isTraceFlow && selectedIdx !== -1) {
          quizStepNumber = selectedIdx + 1;
        }

        if (quizOverlay.checked) {
          if (selectedIdx !== -1 && isExpected) {
            if (quizOverlay.isTraceFlow) {
              quizState =
                quizOverlay.expectedNodeIds[selectedIdx] === id ? 'correct' : 'wrong';
            } else {
              quizState = 'correct';
            }
          } else if (selectedIdx !== -1 && !isExpected) {
            quizState = 'wrong';
          } else if (isExpected) {
            quizState = 'missed';
          }
        } else if (selectedIdx !== -1) {
          quizState = 'selected';
        }
      }

      return {
        ...node,
        data: {
          ...node.data,
          isSelected,
          diffStatus,
          masteryPercent,
          quizStepNumber,
          quizState
        }
      };
    },
    [selectedNodeId, nodeDiffStatusMap, showMastery, masteryMap, quizOverlay]
  );

  const runLayout = useCallback(async () => {
    const result = await layoutArchGraph(
      visibleNodes,
      visibleEdges,
      childCountByParentId,
      selectedNodeId,
      selectedEdgeId,
      nodeDiffStatusMap,
      edgeDiffStatusMap
    );
    setNodes(result.nodes.map(decorateNodeData));
    setEdges(result.edges);
    window.requestAnimationFrame(() => {
      void fitView({ padding: 0.2, duration: 220 });
    });
  }, [
    visibleNodes,
    visibleEdges,
    childCountByParentId,
    selectedNodeId,
    selectedEdgeId,
    nodeDiffStatusMap,
    edgeDiffStatusMap,
    decorateNodeData,
    setNodes,
    setEdges,
    fitView
  ]);

  const lastLevelRef = useRef<string | null | undefined>(undefined);
  const lastDiffModeRef = useRef<boolean>(false);

  // Run ELK layout when visible graph structure changes (debounced ~250ms for smooth streaming)
  useEffect(() => {
    const levelChanged = lastLevelRef.current !== currentParentId;
    const diffModeChanged = lastDiffModeRef.current !== Boolean(graphDiff);
    if (layoutFrozen && !levelChanged && !diffModeChanged) {
      return;
    }
    lastLevelRef.current = currentParentId;
    lastDiffModeRef.current = Boolean(graphDiff);

    let cancelled = false;
    const delayMs = levelChanged || diffModeChanged || visibleNodes.length === 0 ? 0 : 250;

    const timerId = window.setTimeout(() => {
      void layoutArchGraph(
        visibleNodes,
        visibleEdges,
        childCountByParentId,
        selectedNodeId,
        selectedEdgeId,
        nodeDiffStatusMap,
        edgeDiffStatusMap
      ).then((result) => {
        if (cancelled) return;
        setNodes(result.nodes.map(decorateNodeData));
        setEdges(result.edges);
        if (result.nodes.length > 0) {
          window.requestAnimationFrame(() => {
            if (!cancelled) {
              void fitView({ padding: 0.2, duration: 220 });
            }
          });
        }
      });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timerId);
    };
    // Intentionally excludes selection/quiz/mastery so overlays never reset node positions
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    visibleNodes,
    visibleEdges,
    childCountByParentId,
    currentParentId,
    graphDiff,
    focusDiffChanges,
    layoutFrozen
  ]);

  // Update selection, quiz, mastery & connected-edge highlights without re-running ELK layout
  useEffect(() => {
    setNodes((prev) => prev.map(decorateNodeData));

    setEdges((prev) =>
      prev.map((edge) => {
        const archEdge = edge.data?.archEdge;
        const diffStatus = edgeDiffStatusMap?.get(edge.id);
        const baseColor = archEdge ? getFlowTypeColor(archEdge.flowType) : '#94a3b8';
        const isConnectedToSelectedNode =
          !quizOverlay.active &&
          selectedNodeId !== null &&
          (edge.source === selectedNodeId || edge.target === selectedNodeId);
        const isSelectedEdge = !quizOverlay.active && edge.id === selectedEdgeId;
        const isHighlighted = isSelectedEdge || isConnectedToSelectedNode;
        const isDimmed =
          !quizOverlay.active &&
          (selectedNodeId !== null || selectedEdgeId !== null) &&
          !isHighlighted;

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
          ...edge,
          animated: isHighlighted || diffStatus === 'added',
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: stroke,
            width: 18,
            height: 18
          },
          style: {
            ...edge.style,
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
          }
        };
      })
    );
  }, [
    decorateNodeData,
    selectedNodeId,
    selectedEdgeId,
    edgeDiffStatusMap,
    quizOverlay.active,
    setNodes,
    setEdges
  ]);

  return (
    <div className="canvas-pane">
      <ReactFlow
        nodes={nodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodesDraggable={!layoutFrozen}
        nodesConnectable={false}
        elementsSelectable
        onNodeClick={(_event, node) => {
          if (quizOverlay.active) {
            onQuizNodeClick(node.data.archNode.id);
            return;
          }
          onSelectNode(node.data.archNode);
        }}
        onNodeDoubleClick={(_event, node) => {
          if (quizOverlay.active) {
            return;
          }
          if (node.data.hasChildren) {
            onDrillIn(node.data.archNode.id);
          }
        }}
        onEdgeClick={(_event, edge) => {
          if (quizOverlay.active) {
            return;
          }
          if (edge.data?.archEdge) {
            onSelectEdge(edge.data.archEdge);
          }
        }}
        onPaneClick={() => {
          if (!quizOverlay.active) {
            onClearSelection();
          }
        }}
        fitView
        minZoom={0.25}
        maxZoom={1.75}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="rgba(148, 163, 184, 0.18)"
        />
        <Controls showInteractive={false} />

        {currentParentNode && (
          <Panel position="top-left">
            <div className="canvas-level-bar">
              <button
                type="button"
                className="breadcrumb-btn"
                onClick={onNavigateRoot}
              >
                System Overview
              </button>
              <ChevronRight size={13} className="breadcrumb-sep" />
              <span className="breadcrumb-btn active">{currentParentNode.label}</span>
            </div>
          </Panel>
        )}

        {graphDiff && (
          <Panel position="top-center">
            <div className="diff-banner" role="region" aria-label="PR Architectural Diff">
              <div className="diff-banner-main">
                <span className="diff-ref-pill">
                  <GitCompareArrows size={12} />
                  {graphDiff.baseRef} → {graphDiff.headRef}
                </span>
                <span className="diff-banner-summary" title={graphDiff.highLevelSummary}>
                  {graphDiff.highLevelSummary}
                </span>
              </div>
              <div className="diff-banner-actions">
                <button
                  type="button"
                  className={`btn ${focusDiffChanges ? 'btn-active' : 'btn-ghost'}`}
                  onClick={onToggleFocusDiffChanges}
                  title="Hide isolated unchanged nodes and focus on changed subsystems and their neighbors"
                >
                  <Filter size={12} />
                  Focus Changes + Neighbors
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={onExitDiffMode}
                  title="Exit PR Diff overlay"
                >
                  <X size={12} />
                  Exit Diff
                </button>
              </div>
            </div>
          </Panel>
        )}

        <Panel position="top-right">
          <div className="canvas-controls-panel">
            <button
              type="button"
              className={`btn ${layoutFrozen ? 'btn-active' : 'btn-ghost'}`}
              onClick={onToggleFreeze}
              title={
                layoutFrozen
                  ? 'Unfreeze layout to allow dragging and auto-layout'
                  : 'Freeze layout to lock node positions'
              }
            >
              {layoutFrozen ? <Lock size={13} /> : <Unlock size={13} />}
              {layoutFrozen ? 'Layout Frozen' : 'Freeze Layout'}
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void runLayout()}
              disabled={layoutFrozen}
              title="Re-run ELK auto-layout"
            >
              <RefreshCw size={13} />
              Auto-Layout
            </button>

            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => void fitView({ padding: 0.2, duration: 220 })}
              title="Fit graph to view"
            >
              <Maximize2 size={13} />
              Fit View
            </button>
          </div>
        </Panel>
      </ReactFlow>
    </div>
  );
}
