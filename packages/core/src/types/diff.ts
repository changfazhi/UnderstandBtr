import type { ArchEdge, ArchNode } from './graph.js';

export type DiffStatus = 'added' | 'modified' | 'removed' | 'unchanged';

export interface NodeDiff {
  node: ArchNode;
  status: DiffStatus;
  changeSummary?: string;
  changedFiles: string[];
}

export interface EdgeDiff {
  edge: ArchEdge;
  status: DiffStatus;
  changeSummary?: string;
}

export interface GraphDiff {
  baseRef: string;
  headRef: string;
  nodes: NodeDiff[];
  edges: EdgeDiff[];
  highLevelSummary: string;
}
