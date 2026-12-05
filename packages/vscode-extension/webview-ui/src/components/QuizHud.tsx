import type { QuizQuestionKind, QuizSession } from '@arch-swarm/core/browser';
import {
  ArrowRight,
  CheckCircle2,
  HelpCircle,
  Lightbulb,
  RotateCcw,
  Trophy,
  X,
  XCircle
} from 'lucide-react';

export interface QuizHudProps {
  session: QuizSession;
  selectedNodeIds: string[];
  checked: boolean;
  isCorrect: boolean | null;
  revealedHints: number;
  score: number;
  answeredCount: number;
  isFinished: boolean;
  nodeLabelMap: Map<string, string>;
  onRevealHint: () => void;
  onClearAnswer: () => void;
  onSubmitAnswer: () => void;
  onNextQuestion: () => void;
  onRestartQuiz: () => void;
  onExitQuiz: () => void;
}

const KIND_LABELS: Record<QuizQuestionKind, string> = {
  locate: 'Locate',
  trace_flow: 'Trace Flow',
  blast_radius: 'Blast Radius',
  code_match: 'Code Match'
};

const KIND_INSTRUCTIONS: Record<QuizQuestionKind, string> = {
  locate: 'Click the matching subsystem node on the diagram.',
  trace_flow: 'Click nodes in order along the execution flow (1 → 2 → 3).',
  blast_radius: 'Click all directly impacted nodes on the diagram.',
  code_match: 'Click the node that owns the code snippet below.'
};

export function QuizHud({
  session,
  selectedNodeIds,
  checked,
  isCorrect,
  revealedHints,
  score,
  answeredCount,
  isFinished,
  nodeLabelMap,
  onRevealHint,
  onClearAnswer,
  onSubmitAnswer,
  onNextQuestion,
  onRestartQuiz,
  onExitQuiz
}: QuizHudProps) {
  const total = session.questions.length;
  const question = session.questions[session.currentIndex];

  if (isFinished || !question) {
    const accuracy = total > 0 ? Math.round((score / total) * 100) : 0;
    return (
      <section className="quiz-hud" aria-label="Architecture Quiz Complete">
        <div className="quiz-hud-header">
          <div className="quiz-hud-meta">
            <span className="quiz-kind-badge">
              <Trophy size={12} />
              Quiz Complete
            </span>
          </div>
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onExitQuiz}
            title="Exit Quiz"
            aria-label="Exit Quiz"
          >
            <X size={14} />
          </button>
        </div>

        <div className="quiz-summary-body">
          <div className="quiz-final-score">
            {score} / {total} correct ({accuracy}%)
          </div>
          <p className="quiz-summary-note">
            Your subsystem mastery has been saved. Toggle <strong>Mastery</strong> in the top bar
            to inspect your accuracy heatmap across the architecture.
          </p>
        </div>

        <div className="quiz-hud-actions">
          <button type="button" className="btn btn-secondary" onClick={onExitQuiz}>
            Exit Quiz
          </button>
          <button type="button" className="btn btn-primary" onClick={onRestartQuiz}>
            <RotateCcw size={13} />
            New Quiz
          </button>
        </div>
      </section>
    );
  }

  const hasMoreHints = revealedHints < question.hints.length;
  const isLastQuestion = session.currentIndex >= total - 1;

  return (
    <section className="quiz-hud" aria-label="Architecture Tracing Quiz">
      <div className="quiz-hud-header">
        <div className="quiz-hud-meta">
          <span className="quiz-kind-badge">
            <HelpCircle size={12} />
            {KIND_LABELS[question.kind]}
          </span>
          <span className="quiz-progress">
            Q {session.currentIndex + 1}/{total}
          </span>
          <span className="quiz-score">
            Score: {score}/{answeredCount}
          </span>
        </div>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onExitQuiz}
          title="Exit Quiz"
          aria-label="Exit Quiz"
        >
          <X size={14} />
        </button>
      </div>

      <div className="quiz-prompt">{question.prompt}</div>
      <div className="quiz-instruction">{KIND_INSTRUCTIONS[question.kind]}</div>

      {question.codeSnippet && (
        <pre className="quiz-code-snippet">
          <code>{question.codeSnippet.code}</code>
        </pre>
      )}

      {selectedNodeIds.length > 0 && (
        <div className="quiz-selection-row">
          <span className="quiz-selection-label">Selected:</span>
          <div className="quiz-selection-chips">
            {selectedNodeIds.map((nodeId, idx) => (
              <span key={`${nodeId}-${idx}`} className="quiz-selection-chip">
                {question.kind === 'trace_flow' && (
                  <span className="quiz-chip-step">{idx + 1}</span>
                )}
                {nodeLabelMap.get(nodeId) ?? nodeId}
              </span>
            ))}
          </div>
          {!checked && (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={onClearAnswer}
              style={{ height: 22, padding: '0 6px', fontSize: 11 }}
            >
              Clear
            </button>
          )}
        </div>
      )}

      {revealedHints > 0 && (
        <div className="quiz-hints-box">
          {question.hints.slice(0, revealedHints).map((hint, idx) => (
            <div key={idx} className="quiz-hint-item">
              <Lightbulb size={12} />
              <span>{hint}</span>
            </div>
          ))}
        </div>
      )}

      {checked && (
        <div className={`quiz-feedback ${isCorrect ? 'quiz-feedback-correct' : 'quiz-feedback-wrong'}`}>
          <div className="quiz-feedback-title">
            {isCorrect ? (
              <>
                <CheckCircle2 size={14} />
                <span>Correct!</span>
              </>
            ) : (
              <>
                <XCircle size={14} />
                <span>
                  Not quite — expected:{' '}
                  {question.expectedNodeIds
                    .map((id) => nodeLabelMap.get(id) ?? id)
                    .join(question.kind === 'trace_flow' ? ' → ' : ', ')}
                </span>
              </>
            )}
          </div>
          <div className="quiz-feedback-explanation">{question.explanation}</div>
        </div>
      )}

      <div className="quiz-hud-actions">
        <div style={{ display: 'flex', gap: 6 }}>
          {!checked && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={onRevealHint}
              disabled={!hasMoreHints}
              title={hasMoreHints ? 'Reveal next hint' : 'No more hints'}
            >
              <Lightbulb size={13} />
              Hint ({revealedHints}/{question.hints.length})
            </button>
          )}
        </div>

        <div style={{ display: 'flex', gap: 6 }}>
          {!checked ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={onSubmitAnswer}
              disabled={selectedNodeIds.length === 0}
            >
              Submit / Check
            </button>
          ) : (
            <button type="button" className="btn btn-primary" onClick={onNextQuestion}>
              {isLastQuestion ? 'Finish Quiz' : 'Next Question'}
              <ArrowRight size={13} />
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
