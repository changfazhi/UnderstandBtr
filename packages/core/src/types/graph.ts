export type NodeKind = 'ui' | 'api' | 'service' | 'data' | 'infra' | 'shared';
export type NodeStatus = 'skeleton' | 'exploring' | 'ready';
export type EdgeFlowType = 'request' | 'data' | 'event' | 'import';

export interface CodeAnchor {
  filePath: string; // Workspace-relative path
  startLine: number; // 1-indexed
  endLine: number; // 1-indexed
  symbolName?: string;
  note: string;
}

export interface ArchNode {
  id: string;
  label: string;
  level: 1 | 2;
  parentId?: string;
  kind: NodeKind;
  summary: string;
  anchors: CodeAnchor[];
  status: NodeStatus;
}

export interface ArchEdge {
  id: string;
  source: string;
  target: string;
  label: string;
  flowType: EdgeFlowType;
  anchors: CodeAnchor[];
}

export interface CodebaseGraph {
  version: number;
  workspaceId: string;
  gitCommitSha?: string;
  generatedAt: string;
  /** Who built this diagram: the editor extension's pipeline or a coding agent (via the MCP server). */
  generatedBy?: 'extension' | 'agent';
  nodes: ArchNode[];
  edges: ArchEdge[];
}

export type LlmProvider = 'openai' | 'anthropic' | 'google';

export type SwarmEvent =
  | { type: 'swarm_started'; totalSubsystems?: number }
  | { type: 'node_added'; node: ArchNode }
  | { type: 'node_updated'; node: ArchNode }
  | { type: 'edge_added'; edge: ArchEdge }
  | { type: 'agent_status'; agentId: string; label: string; status: 'running' | 'done' | 'error'; detail?: string }
  | { type: 'token_usage'; inputTokens: number; outputTokens: number }
  | { type: 'swarm_completed'; graph: CodebaseGraph }
  | { type: 'swarm_cancelled' }
  | { type: 'swarm_error'; message: string };
