import { useEffect, useState } from 'react';
import type { LlmProvider } from '@arch-swarm/core/browser';
import {
  getHostMode,
  onViewerEditors,
  setSelectedEditor,
  type ViewerEditor
} from '../vscodeApi';
import {
  Bot,
  Code2,
  Brain,
  ChevronRight,
  Flame,
  GitCompareArrows,
  KeyRound,
  Loader2,
  Waypoints,
  RefreshCw,
  Sparkles
} from 'lucide-react';

export interface StaleStatusState {
  isStale: boolean;
  changedFiles: string[];
  cachedCommitSha?: string;
  currentCommitSha?: string;
}

export interface TopBarProps {
  workspaceName: string;
  currentSubsystemLabel: string | null;
  configuredProviders: LlmProvider[];
  activeProvider: LlmProvider;
  isAnalyzing: boolean;
  staleStatus: StaleStatusState;
  quizActive: boolean;
  showMastery: boolean;
  diffActive: boolean;
  onNavigateRoot: () => void;
  onSelectProvider: (provider: LlmProvider) => void;
  onConfigureApiKey: () => void;
  onRunAnalysis: () => void;
  onBuildWithClaudeCode: () => void;
  onRefreshAnalysis: () => void;
  onStartQuiz: () => void;
  onToggleMastery: () => void;
  onComparePrDiff: () => void;
}

const PROVIDERS: Array<{ id: LlmProvider; label: string }> = [
  { id: 'anthropic', label: 'Anthropic' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'google', label: 'Google' }
];

export function TopBar({
  workspaceName,
  currentSubsystemLabel,
  configuredProviders,
  activeProvider,
  isAnalyzing,
  staleStatus,
  quizActive,
  showMastery,
  diffActive,
  onNavigateRoot,
  onSelectProvider,
  onConfigureApiKey,
  onRunAnalysis,
  onBuildWithClaudeCode,
  onRefreshAnalysis,
  onStartQuiz,
  onToggleMastery,
  onComparePrDiff
}: TopBarProps) {
  const isConfigured = configuredProviders.includes(activeProvider);
  const isViewer = getHostMode() === 'viewer';
  const changedCount = staleStatus.changedFiles.length;
  const refreshVerb = isViewer ? 'Copy refresh prompt' : 'Refresh';

  return (
    <>
    <header className="top-bar">
      <div className="top-bar-left">
        <div className="brand-mark">
          <Waypoints size={17} aria-hidden />
          <span>UnderstandBtr</span>
        </div>

        <span className="workspace-pill" title={workspaceName}>
          {workspaceName}
        </span>

        <nav className="breadcrumb-nav" aria-label="Architecture level">
          <button
            type="button"
            className={`breadcrumb-btn${currentSubsystemLabel === null ? ' active' : ''}`}
            onClick={onNavigateRoot}
            title="Back to the system overview (Esc)"
          >
            System overview
          </button>

          {currentSubsystemLabel && (
            <>
              <ChevronRight size={13} className="breadcrumb-sep" />
              <span className="breadcrumb-btn active">{currentSubsystemLabel}</span>
            </>
          )}
        </nav>

      </div>

      {isViewer ? (
        <ViewerControls />
      ) : (
      <div className="top-bar-right">
        <button
          type="button"
          className={`btn ${quizActive ? 'btn-active' : 'btn-secondary'}`}
          onClick={onStartQuiz}
          disabled={isAnalyzing}
          title="Start an interactive architecture tracing quiz"
        >
          <Brain size={13} />
          <span className="btn-label">Quiz</span>
        </button>

        <button
          type="button"
          className={`btn ${showMastery ? 'btn-active' : 'btn-secondary'}`}
          onClick={onToggleMastery}
          title="Toggle subsystem mastery heatmap overlay"
        >
          <Flame size={13} />
          <span className="btn-label">Mastery</span>
        </button>

        <button
          type="button"
          className={`btn ${diffActive ? 'btn-active' : 'btn-secondary'}`}
          onClick={onComparePrDiff}
          disabled={isAnalyzing}
          title="Compare branch or PR architectural diff"
        >
          <GitCompareArrows size={13} />
          <span className="btn-label">PR Diff</span>
        </button>

        <div
          className="provider-group"
          title={
            isConfigured
              ? `${activeProvider} API key configured`
              : `${activeProvider} API key not configured`
          }
        >
          <span className={`provider-dot${isConfigured ? ' configured' : ''}`} />
          <select
            className="provider-select"
            aria-label="LLM Provider"
            value={activeProvider}
            disabled={isAnalyzing}
            onChange={(e) => onSelectProvider(e.target.value as LlmProvider)}
          >
            {PROVIDERS.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.label}
                {configuredProviders.includes(provider.id) ? ' ✓' : ''}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onConfigureApiKey}
          title="Store or update your BYOK API key in VS Code SecretStorage"
        >
          <KeyRound size={13} />
          <span className="btn-label">API Key</span>
        </button>

        <button
          type="button"
          className={`btn ${isConfigured ? 'btn-secondary' : 'btn-primary'}`}
          onClick={onBuildWithClaudeCode}
          disabled={isAnalyzing}
          title="Build the diagram with Claude Code in the terminal. Uses your Claude plan; no API key needed."
        >
          <Bot size={13} />
          <span className="btn-label">Build with Claude Code</span>
        </button>

        <button
          type="button"
          className={`btn ${isConfigured ? 'btn-primary' : 'btn-secondary'}`}
          onClick={onRunAnalysis}
          disabled={isAnalyzing}
          title="Build the diagram here in VS Code with your own API key"
        >
          {isAnalyzing ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
          <span className="btn-label">{isAnalyzing ? 'Analyzing...' : 'Analyze Codebase'}</span>
        </button>
      </div>
      )}
    </header>
      {staleStatus.isStale && (
        <div className="stale-notice" role="status">
          <span className="stale-notice-text">
            {changedCount > 0
              ? `${changedCount} ${changedCount === 1 ? 'file has' : 'files have'} changed since this diagram was built.`
              : 'The code has changed since this diagram was built.'}
          </span>
          <button
            type="button"
            className="stale-notice-btn"
            onClick={onRefreshAnalysis}
            disabled={isAnalyzing}
            title={
              changedCount > 0
                ? `Changed files:\n${staleStatus.changedFiles.slice(0, 10).join('\n')}`
                : 'Workspace has changed since last analysis'
            }
          >
            <RefreshCw size={12} aria-hidden />
            {refreshVerb}
          </button>
        </div>
      )}
    </>
  );
}

/** Browser-viewer toolbar: only what works without an API key. */
function ViewerControls() {
  const [editors, setEditors] = useState<ViewerEditor[]>([]);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(
    () =>
      onViewerEditors((list, current) => {
        setEditors(list);
        setSelected(current);
      }),
    []
  );

  return (
    <div className="top-bar-right">
      <span
        className="agent-view-tag"
        title="Built by your coding agent. Ask it to refresh the diagram after code changes."
      >
        <Bot size={14} aria-hidden />
        Built by your agent
      </span>

      <div className="provider-group" title="Editor used by “Open in editor”">
        <Code2 size={14} aria-hidden />
        {editors.length > 0 ? (
          <select
            className="provider-select"
            aria-label="Editor"
            value={selected ?? ''}
            onChange={(e) => setSelectedEditor(e.target.value)}
          >
            {editors.map((editor) => (
              <option key={editor.id} value={editor.id}>
                {editor.label}
              </option>
            ))}
          </select>
        ) : (
          <span style={{ fontSize: 12, opacity: 0.75 }}>No editor found</span>
        )}
      </div>
    </div>
  );
}
