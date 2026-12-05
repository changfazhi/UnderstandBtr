export type QuizQuestionKind = 'locate' | 'trace_flow' | 'blast_radius' | 'code_match';

export interface QuizQuestion {
  id: string;
  kind: QuizQuestionKind;
  prompt: string;
  /** Ordered node IDs for trace_flow, or target node IDs for locate / blast_radius / code_match */
  expectedNodeIds: string[];
  codeSnippet?: {
    code: string;
    language: string;
  };
  hints: string[];
  explanation: string;
}

export interface QuizSession {
  id: string;
  startedAt: string;
  questions: QuizQuestion[];
  currentIndex: number;
  correctCount: number;
}

export type QuizMasteryMap = Record<string, { correct: number; total: number }>;
