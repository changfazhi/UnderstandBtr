import type { CodeAnchor, CodebaseGraph, LlmProvider, SwarmEvent } from './graph.js';
import type { GraphDiff } from './diff.js';
import type { QuizMasteryMap, QuizSession } from './quiz.js';

export interface ResolvedCodeSnippet {
  anchor: CodeAnchor;
  code: string;
  language: string;
  totalLines: number;
  error?: string;
}

export type ExtensionToWebviewMessage =
  | { type: 'init'; graph: CodebaseGraph; configuredProviders: LlmProvider[]; activeProvider: LlmProvider; workspaceName: string }
  | { type: 'swarm_event'; event: SwarmEvent }
  | { type: 'code_snippets'; requestId: string; snippets: ResolvedCodeSnippet[] }
  | { type: 'graph_diff'; diff: GraphDiff }
  | { type: 'provider_config'; configuredProviders: LlmProvider[]; activeProvider: LlmProvider }
  | { type: 'stale_status'; isStale: boolean; changedFiles: string[]; cachedCommitSha?: string; currentCommitSha?: string }
  | { type: 'quiz_session'; session: QuizSession }
  | { type: 'quiz_mastery'; mastery: QuizMasteryMap }
  | { type: 'git_refs'; refs: string[]; defaultBase: string }
  | { type: 'toast'; level: 'info' | 'warn' | 'error'; message: string };

export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'request_code_snippets'; requestId: string; anchors: CodeAnchor[] }
  | { type: 'open_in_ide'; anchor: CodeAnchor }
  | { type: 'configure_api_key'; provider?: LlmProvider }
  | { type: 'select_provider'; provider: LlmProvider }
  | { type: 'run_analysis' }
  | { type: 'cancel_analysis' }
  | { type: 'refresh_analysis' }
  | { type: 'build_with_claude_code'; mode?: 'build' | 'refresh' }
  | { type: 'start_quiz'; count?: number; focusSubsystemId?: string }
  | { type: 'save_quiz_mastery'; mastery: QuizMasteryMap }
  | { type: 'compare_pr_diff'; baseRef?: string; headRef?: string }
  | { type: 'open_diff_in_ide'; filePath: string; baseRef: string; headRef: string }
  | { type: 'clear_diff_mode' };
