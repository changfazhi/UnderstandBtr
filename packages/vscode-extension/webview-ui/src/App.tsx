import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import type {
  ArchEdge,
  ArchNode,
  CodebaseGraph,
  GraphDiff,
  LlmProvider,
  QuizMasteryMap,
  QuizSession
} from '@arch-swarm/core/browser';
import { ArchCanvas, type QuizOverlayState } from './components/ArchCanvas';
import {
  CodeDrawer,
  type DrawerDiffContext,
  type SelectedElement
} from './components/CodeDrawer';
import { QuizHud } from './components/QuizHud';
import { SwarmStatus, type SwarmRunState } from './components/SwarmStatus';
import { TopBar, type StaleStatusState } from './components/TopBar';
import { onExtensionMessage, postToExtension } from './vscodeApi';

interface ToastItem {
  id: number;
  level: 'info' | 'warn' | 'error';
  message: string;
}

interface ActiveQuizState {
  session: QuizSession;
  selectedNodeIds: string[];
  checked: boolean;
  isCorrect: boolean | null;
  revealedHints: number;
  score: number;
  answeredCount: number;
  isFinished: boolean;
}

const INITIAL_SWARM_STATE: SwarmRunState = {
  status: 'idle',
  agents: [],
  inputTokens: 0,
  outputTokens: 0,
  visible: false
};

const INITIAL_STALE_STATE: StaleStatusState = {
  isStale: false,
  changedFiles: []
};

function upsertNode(nodes: ArchNode[], incoming: ArchNode): ArchNode[] {
  const index = nodes.findIndex((n) => n.id === incoming.id);
  if (index === -1) {
    return [...nodes, incoming];
  }
  const next = [...nodes];
  next[index] = incoming;
  return next;
}

function upsertEdge(edges: ArchEdge[], incoming: ArchEdge): ArchEdge[] {
  const index = edges.findIndex((e) => e.id === incoming.id);
  if (index === -1) {
    return [...edges, incoming];
  }
  const next = [...edges];
  next[index] = incoming;
  return next;
}

export function App() {
  const [graph, setGraph] = useState<CodebaseGraph | null>(null);
  const [workspaceName, setWorkspaceName] = useState('Loading workspace...');
  const [configuredProviders, setConfiguredProviders] = useState<LlmProvider[]>([]);
  const [activeProvider, setActiveProvider] = useState<LlmProvider>('anthropic');
  const [currentParentId, setCurrentParentId] = useState<string | null>(null);
  const [selection, setSelection] = useState<SelectedElement | null>(null);
  const [layoutFrozen, setLayoutFrozen] = useState(false);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [swarm, setSwarm] = useState<SwarmRunState>(INITIAL_SWARM_STATE);

  // Phase 3: Stale status
  const [staleStatus, setStaleStatus] = useState<StaleStatusState>(INITIAL_STALE_STATE);

  // Phase 4: Quiz & Mastery
  const [quiz, setQuiz] = useState<ActiveQuizState | null>(null);
  const [masteryMap, setMasteryMap] = useState<QuizMasteryMap>({});
  const [showMastery, setShowMastery] = useState(false);

  // Phase 5: Unified PR Diff Overlay
  const [graphDiff, setGraphDiff] = useState<GraphDiff | null>(null);
  const [focusDiffChanges, setFocusDiffChanges] = useState(false);

  const dismissTimerRef = useRef<number | null>(null);

  const clearDismissTimer = useCallback(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
  }, []);

  const scheduleStatusAutoHide = useCallback(
    (delayMs = 8000) => {
      clearDismissTimer();
      dismissTimerRef.current = window.setTimeout(() => {
        setSwarm((prev) => (prev.status === 'running' ? prev : { ...prev, visible: false }));
        dismissTimerRef.current = null;
      }, delayMs);
    },
    [clearDismissTimer]
  );

  const pushToast = useCallback((level: ToastItem['level'], message: string) => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-2), { id, level, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 4500);
  }, []);

  useEffect(() => {
    const unsubscribe = onExtensionMessage((message) => {
      switch (message.type) {
        case 'init': {
          setGraph(message.graph);
          setConfiguredProviders(message.configuredProviders);
          setActiveProvider(message.activeProvider);
          setWorkspaceName(message.workspaceName);
          break;
        }
        case 'provider_config': {
          setConfiguredProviders(message.configuredProviders);
          setActiveProvider(message.activeProvider);
          break;
        }
        case 'stale_status': {
          setStaleStatus({
            isStale: message.isStale,
            changedFiles: message.changedFiles,
            cachedCommitSha: message.cachedCommitSha,
            currentCommitSha: message.currentCommitSha
          });
          break;
        }
        case 'quiz_mastery': {
          setMasteryMap(message.mastery);
          break;
        }
        case 'quiz_session': {
          setGraphDiff(null);
          setSelection(null);
          setQuiz({
            session: message.session,
            selectedNodeIds: [],
            checked: false,
            isCorrect: null,
            revealedHints: 0,
            score: 0,
            answeredCount: 0,
            isFinished: message.session.questions.length === 0
          });
          break;
        }
        case 'graph_diff': {
          setQuiz(null);
          setSelection(null);
          setCurrentParentId(null);
          setGraphDiff(message.diff);
          setFocusDiffChanges(false);
          break;
        }
        case 'toast': {
          pushToast(message.level, message.message);
          break;
        }
        case 'swarm_event': {
          const ev = message.event;
          switch (ev.type) {
            case 'swarm_started': {
              clearDismissTimer();
              setQuiz(null);
              setGraphDiff(null);
              setCurrentParentId(null);
              setSelection(null);
              setGraph((prev) => ({
                version: (prev?.version ?? 0) + 1,
                workspaceId: prev?.workspaceId ?? 'workspace',
                generatedAt: new Date().toISOString(),
                nodes: [],
                edges: []
              }));
              setSwarm({
                status: 'running',
                totalSubsystems: ev.totalSubsystems,
                agents: [],
                inputTokens: 0,
                outputTokens: 0,
                visible: true
              });
              break;
            }
            case 'node_added':
            case 'node_updated': {
              setGraph((prev) => {
                const base: CodebaseGraph = prev ?? {
                  version: 1,
                  workspaceId: 'workspace',
                  generatedAt: new Date().toISOString(),
                  nodes: [],
                  edges: []
                };
                return {
                  ...base,
                  nodes: upsertNode(base.nodes, ev.node)
                };
              });
              setSelection((prev) =>
                prev && prev.kind === 'node' && prev.node.id === ev.node.id
                  ? { kind: 'node', node: ev.node }
                  : prev
              );
              break;
            }
            case 'edge_added': {
              setGraph((prev) => {
                const base: CodebaseGraph = prev ?? {
                  version: 1,
                  workspaceId: 'workspace',
                  generatedAt: new Date().toISOString(),
                  nodes: [],
                  edges: []
                };
                return {
                  ...base,
                  edges: upsertEdge(base.edges, ev.edge)
                };
              });
              break;
            }
            case 'agent_status': {
              setSwarm((prev) => {
                const idx = prev.agents.findIndex((a) => a.agentId === ev.agentId);
                const entry = {
                  agentId: ev.agentId,
                  label: ev.label,
                  status: ev.status,
                  detail: ev.detail
                };
                const agents =
                  idx === -1
                    ? [...prev.agents, entry]
                    : prev.agents.map((a, i) => (i === idx ? entry : a));
                return { ...prev, agents, visible: true };
              });
              break;
            }
            case 'token_usage': {
              setSwarm((prev) => ({
                ...prev,
                inputTokens: prev.inputTokens + ev.inputTokens,
                outputTokens: prev.outputTokens + ev.outputTokens
              }));
              break;
            }
            case 'swarm_completed': {
              setGraph(ev.graph);
              setSwarm((prev) => ({
                ...prev,
                status: 'completed',
                visible: true
              }));
              pushToast(
                'info',
                `Analysis complete: ${ev.graph.nodes.length} nodes, ${ev.graph.edges.length} edges.`
              );
              scheduleStatusAutoHide(8000);
              break;
            }
            case 'swarm_cancelled': {
              setSwarm((prev) => ({
                ...prev,
                status: 'cancelled',
                visible: true
              }));
              pushToast('warn', 'Codebase analysis cancelled.');
              scheduleStatusAutoHide(6000);
              break;
            }
            case 'swarm_error': {
              setSwarm((prev) => ({
                ...prev,
                status: 'error',
                errorMessage: ev.message,
                visible: true
              }));
              pushToast('error', ev.message);
              break;
            }
          }
          break;
        }
        case 'code_snippets':
        case 'git_refs':
          break;
      }
    });

    postToExtension({ type: 'ready' });
    return () => {
      clearDismissTimer();
      unsubscribe();
    };
  }, [pushToast, clearDismissTimer, scheduleStatusAutoHide]);

  const activeNodes = useMemo(
    () => (graphDiff ? graphDiff.nodes.map((nd) => nd.node) : graph?.nodes ?? []),
    [graph, graphDiff]
  );

  const nodeLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of activeNodes) {
      map.set(node.id, node.label);
    }
    return map;
  }, [activeNodes]);

  const currentSubsystemLabel = useMemo(() => {
    if (!currentParentId) return null;
    return activeNodes.find((n) => n.id === currentParentId)?.label ?? null;
  }, [activeNodes, currentParentId]);

  const drawerDiffContext = useMemo<DrawerDiffContext | undefined>(() => {
    if (!graphDiff || !selection) return undefined;
    if (selection.kind === 'node') {
      const nodeDiff = graphDiff.nodes.find((nd) => nd.node.id === selection.node.id);
      return {
        baseRef: graphDiff.baseRef,
        headRef: graphDiff.headRef,
        nodeDiff
      };
    }
    const edgeDiff = graphDiff.edges.find((ed) => ed.edge.id === selection.edge.id);
    return {
      baseRef: graphDiff.baseRef,
      headRef: graphDiff.headRef,
      edgeDiff
    };
  }, [graphDiff, selection]);

  const handleSelectNode = useCallback((node: ArchNode) => {
    setSelection({ kind: 'node', node });
  }, []);

  const handleSelectEdge = useCallback((edge: ArchEdge) => {
    setSelection({ kind: 'edge', edge });
  }, []);

  const handleClearSelection = useCallback(() => {
    setSelection(null);
  }, []);

  const handleDrillIn = useCallback((parentId: string) => {
    setCurrentParentId(parentId);
    setSelection(null);
  }, []);

  const handleNavigateRoot = useCallback(() => {
    setCurrentParentId(null);
    setSelection(null);
  }, []);

  // Esc: close the code panel if it is open, otherwise go back to the system overview.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable="true"]')) return;
      if (selection) {
        setSelection(null);
      } else if (currentParentId) {
        setCurrentParentId(null);
      } else {
        return;
      }
      event.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selection, currentParentId]);

  const handleSelectProvider = useCallback((provider: LlmProvider) => {
    setActiveProvider(provider);
    postToExtension({ type: 'select_provider', provider });
  }, []);

  const handleConfigureApiKey = useCallback(() => {
    postToExtension({ type: 'configure_api_key', provider: activeProvider });
  }, [activeProvider]);

  const handleRunAnalysis = useCallback(() => {
    postToExtension({ type: 'run_analysis' });
  }, []);

  const handleBuildWithClaudeCode = useCallback(() => {
    postToExtension({ type: 'build_with_claude_code', mode: 'build' });
  }, []);

  const handleRefreshAnalysis = useCallback(() => {
    postToExtension({ type: 'refresh_analysis' });
  }, []);

  const handleCancelAnalysis = useCallback(() => {
    postToExtension({ type: 'cancel_analysis' });
  }, []);

  const handleDismissStatus = useCallback(() => {
    clearDismissTimer();
    setSwarm((prev) => ({ ...prev, visible: false }));
  }, [clearDismissTimer]);

  const handleStartQuiz = useCallback(() => {
    postToExtension({
      type: 'start_quiz',
      count: 5,
      focusSubsystemId: currentParentId ?? undefined
    });
  }, [currentParentId]);

  const handleComparePrDiff = useCallback(() => {
    postToExtension({ type: 'compare_pr_diff' });
  }, []);

  const handleExitDiffMode = useCallback(() => {
    setGraphDiff(null);
    setFocusDiffChanges(false);
    setSelection(null);
    postToExtension({ type: 'clear_diff_mode' });
  }, []);

  // Quiz interactions
  const handleQuizNodeClick = useCallback((nodeId: string) => {
    setQuiz((prev) => {
      if (!prev || prev.checked || prev.isFinished) return prev;
      const question = prev.session.questions[prev.session.currentIndex];
      if (!question) return prev;

      let nextSelected: string[];
      if (question.kind === 'trace_flow') {
        if (prev.selectedNodeIds.includes(nodeId)) {
          nextSelected = prev.selectedNodeIds.filter((id) => id !== nodeId);
        } else {
          nextSelected = [...prev.selectedNodeIds, nodeId];
        }
      } else if (question.kind === 'blast_radius' || question.expectedNodeIds.length > 1) {
        if (prev.selectedNodeIds.includes(nodeId)) {
          nextSelected = prev.selectedNodeIds.filter((id) => id !== nodeId);
        } else {
          nextSelected = [...prev.selectedNodeIds, nodeId];
        }
      } else {
        // Single-target locate / code_match
        nextSelected = prev.selectedNodeIds[0] === nodeId ? [] : [nodeId];
      }

      return { ...prev, selectedNodeIds: nextSelected };
    });
  }, []);

  const handleSubmitQuizAnswer = useCallback(() => {
    setQuiz((prev) => {
      if (!prev || prev.checked || prev.isFinished) return prev;
      const question = prev.session.questions[prev.session.currentIndex];
      if (!question) return prev;

      const selected = prev.selectedNodeIds;
      const expected = question.expectedNodeIds;

      let isCorrect: boolean;
      if (question.kind === 'trace_flow') {
        isCorrect =
          selected.length === expected.length &&
          selected.every((id, index) => id === expected[index]);
      } else {
        const expectedSet = new Set(expected);
        isCorrect =
          selected.length === expectedSet.size && selected.every((id) => expectedSet.has(id));
      }

      // Persist updated mastery for each expected node
      setMasteryMap((prevMastery) => {
        const nextMastery: QuizMasteryMap = { ...prevMastery };
        for (const nodeId of expected) {
          const existing = nextMastery[nodeId] ?? { correct: 0, total: 0 };
          nextMastery[nodeId] = {
            correct: existing.correct + (isCorrect ? 1 : 0),
            total: existing.total + 1
          };
        }
        postToExtension({ type: 'save_quiz_mastery', mastery: nextMastery });
        return nextMastery;
      });

      return {
        ...prev,
        checked: true,
        isCorrect,
        score: prev.score + (isCorrect ? 1 : 0),
        answeredCount: prev.answeredCount + 1
      };
    });
  }, []);

  const handleNextQuizQuestion = useCallback(() => {
    setQuiz((prev) => {
      if (!prev) return null;
      const nextIndex = prev.session.currentIndex + 1;
      if (nextIndex >= prev.session.questions.length) {
        return {
          ...prev,
          isFinished: true,
          checked: false,
          selectedNodeIds: []
        };
      }
      return {
        ...prev,
        session: {
          ...prev.session,
          currentIndex: nextIndex,
          correctCount: prev.score
        },
        selectedNodeIds: [],
        checked: false,
        isCorrect: null,
        revealedHints: 0
      };
    });
  }, []);

  const quizOverlay = useMemo<QuizOverlayState>(() => {
    if (!quiz || quiz.isFinished) {
      return {
        active: false,
        isTraceFlow: false,
        selectedNodeIds: [],
        expectedNodeIds: [],
        checked: false
      };
    }
    const question = quiz.session.questions[quiz.session.currentIndex];
    return {
      active: Boolean(question),
      isTraceFlow: question?.kind === 'trace_flow',
      selectedNodeIds: quiz.selectedNodeIds,
      expectedNodeIds: question?.expectedNodeIds ?? [],
      checked: quiz.checked
    };
  }, [quiz]);

  const selectedNodeId = selection?.kind === 'node' ? selection.node.id : null;
  const selectedEdgeId = selection?.kind === 'edge' ? selection.edge.id : null;
  const isAnalyzing = swarm.status === 'running';

  return (
    <div className="app-shell">
      <TopBar
        workspaceName={workspaceName}
        currentSubsystemLabel={currentSubsystemLabel}
        configuredProviders={configuredProviders}
        activeProvider={activeProvider}
        isAnalyzing={isAnalyzing}
        staleStatus={staleStatus}
        quizActive={Boolean(quiz)}
        showMastery={showMastery}
        diffActive={Boolean(graphDiff)}
        onNavigateRoot={handleNavigateRoot}
        onSelectProvider={handleSelectProvider}
        onConfigureApiKey={handleConfigureApiKey}
        onRunAnalysis={handleRunAnalysis}
        onBuildWithClaudeCode={handleBuildWithClaudeCode}
        onRefreshAnalysis={handleRefreshAnalysis}
        onStartQuiz={handleStartQuiz}
        onToggleMastery={() => setShowMastery((prev) => !prev)}
        onComparePrDiff={handleComparePrDiff}
      />

      <SwarmStatus
        swarm={swarm}
        activeProvider={activeProvider}
        onCancel={handleCancelAnalysis}
        onDismiss={handleDismissStatus}
      />

      <main className="workspace-body">
        <ReactFlowProvider>
          <ArchCanvas
            graph={graph}
            graphDiff={graphDiff}
            focusDiffChanges={focusDiffChanges}
            onToggleFocusDiffChanges={() => setFocusDiffChanges((prev) => !prev)}
            onExitDiffMode={handleExitDiffMode}
            currentParentId={currentParentId}
            selectedNodeId={selectedNodeId}
            selectedEdgeId={selectedEdgeId}
            layoutFrozen={layoutFrozen}
            showMastery={showMastery}
            masteryMap={masteryMap}
            quizOverlay={quizOverlay}
            onQuizNodeClick={handleQuizNodeClick}
            onToggleFreeze={() => setLayoutFrozen((prev) => !prev)}
            onSelectNode={handleSelectNode}
            onSelectEdge={handleSelectEdge}
            onClearSelection={handleClearSelection}
            onDrillIn={handleDrillIn}
            onNavigateRoot={handleNavigateRoot}
          />
        </ReactFlowProvider>

        {quiz && (
          <QuizHud
            session={quiz.session}
            selectedNodeIds={quiz.selectedNodeIds}
            checked={quiz.checked}
            isCorrect={quiz.isCorrect}
            revealedHints={quiz.revealedHints}
            score={quiz.score}
            answeredCount={quiz.answeredCount}
            isFinished={quiz.isFinished}
            nodeLabelMap={nodeLabelMap}
            onRevealHint={() =>
              setQuiz((prev) =>
                prev ? { ...prev, revealedHints: prev.revealedHints + 1 } : prev
              )
            }
            onClearAnswer={() =>
              setQuiz((prev) => (prev ? { ...prev, selectedNodeIds: [] } : prev))
            }
            onSubmitAnswer={handleSubmitQuizAnswer}
            onNextQuestion={handleNextQuizQuestion}
            onRestartQuiz={handleStartQuiz}
            onExitQuiz={() => setQuiz(null)}
          />
        )}

        {selection && !quiz && (
          <CodeDrawer
            selection={selection}
            diffContext={drawerDiffContext}
            onClose={handleClearSelection}
          />
        )}
      </main>

      {toasts.length > 0 && (
        <div className="toast-stack" role="status" aria-live="polite">
          {toasts.map((toast) => (
            <div key={toast.id} className={`toast-item toast-${toast.level}`}>
              {toast.message}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
