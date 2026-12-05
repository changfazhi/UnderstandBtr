import type { LlmProvider } from '@arch-swarm/core/browser';
import { AlertCircle, CheckCircle2, Loader2, Square, X, XCircle } from 'lucide-react';

export interface AgentStatusEntry {
  agentId: string;
  label: string;
  status: 'running' | 'done' | 'error';
  detail?: string;
}

export interface SwarmRunState {
  status: 'idle' | 'running' | 'completed' | 'cancelled' | 'error';
  totalSubsystems?: number;
  agents: AgentStatusEntry[];
  inputTokens: number;
  outputTokens: number;
  errorMessage?: string;
  visible: boolean;
}

export interface SwarmStatusProps {
  swarm: SwarmRunState;
  activeProvider: LlmProvider;
  onCancel: () => void;
  onDismiss: () => void;
}

// Rough blended USD per 1M tokens (fast + strong tiers) for live cost awareness
const PROVIDER_RATES_PER_MILLION: Record<LlmProvider, { input: number; output: number }> = {
  openai: { input: 1.5, output: 6.0 },
  anthropic: { input: 2.0, output: 10.0 },
  google: { input: 0.5, output: 2.0 }
};

function estimateUsd(provider: LlmProvider, inputTokens: number, outputTokens: number): string {
  const rate = PROVIDER_RATES_PER_MILLION[provider];
  const usd = (inputTokens / 1_000_000) * rate.input + (outputTokens / 1_000_000) * rate.output;
  if (usd < 0.001 && (inputTokens > 0 || outputTokens > 0)) {
    return '<$0.001';
  }
  return `$${usd.toFixed(3)}`;
}

function formatTokens(count: number): string {
  if (count >= 1_000_000) return `${(count / 1_000_000).toFixed(2)}M`;
  if (count >= 1_000) return `${(count / 1_000).toFixed(1)}k`;
  return String(count);
}

export function SwarmStatus({
  swarm,
  activeProvider,
  onCancel,
  onDismiss
}: SwarmStatusProps) {
  if (!swarm.visible || swarm.status === 'idle') {
    return null;
  }

  const isRunning = swarm.status === 'running';
  const totalTokens = swarm.inputTokens + swarm.outputTokens;
  const estCost = estimateUsd(activeProvider, swarm.inputTokens, swarm.outputTokens);

  return (
    <div
      className={`swarm-status-bar swarm-status-${swarm.status}`}
      role="status"
      aria-live="polite"
    >
      <div className="swarm-status-left">
        <div className="swarm-status-headline">
          {swarm.status === 'running' && (
            <>
              <Loader2 size={14} className="spin" />
              <span>
                Swarm analyzing
                {swarm.totalSubsystems ? ` (${swarm.totalSubsystems} subsystems)` : '...'}
              </span>
            </>
          )}
          {swarm.status === 'completed' && (
            <>
              <CheckCircle2 size={14} className="status-icon-done" />
              <span>Analysis complete</span>
            </>
          )}
          {swarm.status === 'cancelled' && (
            <>
              <XCircle size={14} className="status-icon-warn" />
              <span>Analysis cancelled</span>
            </>
          )}
          {swarm.status === 'error' && (
            <>
              <AlertCircle size={14} className="status-icon-error" />
              <span>{swarm.errorMessage ?? 'Analysis failed'}</span>
            </>
          )}
        </div>

        {swarm.agents.length > 0 && (
          <div className="swarm-agents-list">
            {swarm.agents.map((agent) => (
              <span
                key={agent.agentId}
                className={`swarm-agent-pill agent-${agent.status}`}
                title={agent.detail ?? `${agent.label}: ${agent.status}`}
              >
                <span className={`swarm-agent-dot dot-${agent.status}`} />
                <span>{agent.label}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="swarm-status-right">
        <div
          className="swarm-token-metrics"
          title={`Input: ${swarm.inputTokens.toLocaleString()} tokens, Output: ${swarm.outputTokens.toLocaleString()} tokens`}
        >
          <span>In: {formatTokens(swarm.inputTokens)}</span>
          <span className="metric-sep">·</span>
          <span>Out: {formatTokens(swarm.outputTokens)}</span>
          {totalTokens > 0 && (
            <>
              <span className="metric-sep">·</span>
              <span className="metric-cost">~{estCost}</span>
            </>
          )}
        </div>

        {isRunning ? (
          <button
            type="button"
            className="btn btn-danger-subtle"
            onClick={onCancel}
            title="Cancel running codebase analysis"
          >
            <Square size={11} />
            Cancel
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onDismiss}
            title="Dismiss status bar"
            aria-label="Dismiss status bar"
          >
            <X size={13} />
          </button>
        )}
      </div>
    </div>
  );
}
