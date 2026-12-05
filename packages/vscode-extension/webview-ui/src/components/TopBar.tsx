import type { LlmProvider } from '@arch-swarm/core/browser';
import {
  Brain,
  ChevronRight,
  Flame,
  GitCompareArrows,
  KeyRound,
  Loader2,
  Network,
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
  onRefreshAnalysis,
  onStartQuiz,
  onToggleMastery,
  onComparePrDiff
}: TopBarProps) {
  const isConfigured = configuredProviders.includes(activeProvider);
  const changedCount = staleStatus.changedFiles.length;
  const staleLabel =
    changedCount > 0
      ? `${changedCount} ${changedCount === 1 ? 'file' : 'files'} changed · Refresh`
      : 'Stale · Refresh';

  return (
    <header className="top-bar">
      <div className="top-bar-left">
        <div className="brand-mark">
          <Network size={15} />
          <span>Arch Swarm</span>
        </div>

        <span className="workspace-pill" title={workspaceName}>
          {workspaceName}
        </span>

        <nav className="breadcrumb-nav" aria-label="Architecture level">
          <button
            type="button"
            className={`breadcrumb-btn${currentSubsystemLabel === null ? ' active' : ''}`}
            onClick={onNavigateRoot}
          >
            System Overview
          </button>

          {currentSubsystemLabel && (
            <>
              <ChevronRight size={13} className="breadcrumb-sep" />
              <span className="breadcrumb-btn active">{currentSubsystemLabel}</span>
            </>
          )}
        </nav>

        {staleStatus.isStale && (
          <button
            type="button"
            className="stale-pill"
            onClick={onRefreshAnalysis}
            disabled={isAnalyzing}
            title={
              changedCount > 0
                ? `Changed files:\n${staleStatus.changedFiles.slice(0, 10).join('\n')}`
                : 'Workspace has changed since last analysis'
            }
          >
            <RefreshCw size={11} />
            <span>{staleLabel}</span>
          </button>
        )}
      </div>

      <div className="top-bar-right">
        <button
          type="button"
          className={`btn ${quizActive ? 'btn-active' : 'btn-secondary'}`}
          onClick={onStartQuiz}
          disabled={isAnalyzing}
          title="Start an interactive architecture tracing quiz"
        >
          <Brain size={13} />
          Quiz
        </button>

        <button
          type="button"
          className={`btn ${showMastery ? 'btn-active' : 'btn-secondary'}`}
          onClick={onToggleMastery}
          title="Toggle subsystem mastery heatmap overlay"
        >
          <Flame size={13} />
          Mastery
        </button>

        <button
          type="button"
          className={`btn ${diffActive ? 'btn-active' : 'btn-secondary'}`}
          onClick={onComparePrDiff}
          disabled={isAnalyzing}
          title="Compare branch or PR architectural diff"
        >
          <GitCompareArrows size={13} />
          PR Diff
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
          API Key
        </button>

        <button
          type="button"
          className="btn btn-primary"
          onClick={onRunAnalysis}
          disabled={isAnalyzing}
          title="Run live multi-agent codebase analysis"
        >
          {isAnalyzing ? <Loader2 size={13} className="spin" /> : <Sparkles size={13} />}
          {isAnalyzing ? 'Analyzing...' : 'Analyze Codebase'}
        </button>
      </div>
    </header>
  );
}
