import { useEffect, useMemo, useState } from 'react';
import { codeToHtml } from 'shiki';
import type {
  ArchEdge,
  ArchNode,
  CodeAnchor,
  EdgeDiff,
  NodeDiff,
  ResolvedCodeSnippet
} from '@arch-swarm/core/browser';
import {
  Brain,
  ExternalLink,
  FileCode2,
  FileDiff,
  GitCommitHorizontal,
  Loader2,
  X
} from 'lucide-react';
import {
  buildQuizPrompt,
  copyPromptForAgent,
  getHostMode,
  onExtensionMessage,
  postToExtension
} from '../vscodeApi';

export type SelectedElement =
  | { kind: 'node'; node: ArchNode }
  | { kind: 'edge'; edge: ArchEdge };

export interface DrawerDiffContext {
  baseRef: string;
  headRef: string;
  nodeDiff?: NodeDiff;
  edgeDiff?: EdgeDiff;
}

export interface CodeDrawerProps {
  selection: SelectedElement;
  diffContext?: DrawerDiffContext;
  onClose: () => void;
}

const LANGUAGE_ALIASES: Record<string, string> = {
  ts: 'typescript',
  js: 'javascript',
  py: 'python',
  sh: 'bash',
  yml: 'yaml',
  md: 'markdown',
  plaintext: 'text'
};

function normalizeLanguage(lang: string): string {
  const key = lang.trim().toLowerCase();
  return LANGUAGE_ALIASES[key] ?? (key || 'text');
}

function getBaseName(filePath: string): string {
  const parts = filePath.split('/');
  return parts[parts.length - 1] || filePath;
}

function computeBaseLine(snippet: ResolvedCodeSnippet): number {
  const lines = snippet.code.split('\n');
  const { startLine, endLine } = snippet.anchor;
  const span = Math.max(1, endLine - startLine + 1);

  if (snippet.totalLines > 0 && lines.length >= snippet.totalLines) {
    return 1;
  }
  if (lines.length === span) {
    return Math.max(1, startLine);
  }
  const extra = lines.length - span;
  if (extra > 0) {
    return Math.max(1, startLine - Math.floor(extra / 2));
  }
  return Math.max(1, startLine);
}

interface HighlightedSnippetProps {
  snippet: ResolvedCodeSnippet;
}

function HighlightedSnippet({ snippet }: HighlightedSnippetProps) {
  const [html, setHtml] = useState<string | null>(null);
  const baseLine = useMemo(() => computeBaseLine(snippet), [snippet]);
  const lines = useMemo(() => snippet.code.split('\n'), [snippet.code]);

  useEffect(() => {
    let cancelled = false;
    setHtml(null);

    const { startLine, endLine } = snippet.anchor;
    const lang = normalizeLanguage(snippet.language);

    const highlight = async (targetLang: string) =>
      codeToHtml(snippet.code, {
        lang: targetLang,
        theme: 'github-dark-default',
        transformers: [
          {
            line(node, line) {
              const actualLine = baseLine + line - 1;
              node.properties['data-line'] = String(actualLine);
              if (actualLine >= startLine && actualLine <= endLine) {
                this.addClassToHast(node, 'arch-line-highlighted');
              }
            }
          }
        ]
      });

    void highlight(lang)
      .catch(() => highlight('text'))
      .then((rendered) => {
        if (!cancelled) {
          setHtml(rendered);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setHtml(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [snippet, baseLine]);

  if (html) {
    return (
      <div
        className="shiki-container"
        // Shiki escapes code tokens into safe HTML
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  }

  // Fallback <pre> while Shiki loads or if highlighting fails
  return (
    <pre className="fallback-code">
      <code>
        {lines.map((lineText, idx) => {
          const actualLine = baseLine + idx;
          const highlighted =
            actualLine >= snippet.anchor.startLine && actualLine <= snippet.anchor.endLine;
          return (
            <span
              key={actualLine}
              className={`code-line${highlighted ? ' arch-line-highlighted' : ''}`}
            >
              <span className="line-num">{actualLine}</span>
              {lineText || ' '}
            </span>
          );
        })}
      </code>
    </pre>
  );
}

export function CodeDrawer({ selection, diffContext, onClose }: CodeDrawerProps) {
  const anchors: CodeAnchor[] =
    selection.kind === 'node' ? selection.node.anchors : selection.edge.anchors;

  const [activeIndex, setActiveIndex] = useState(0);
  const [snippets, setSnippets] = useState<ResolvedCodeSnippet[]>([]);
  const [loading, setLoading] = useState(false);

  const selectionKey =
    selection.kind === 'node' ? `node:${selection.node.id}` : `edge:${selection.edge.id}`;

  useEffect(() => {
    setActiveIndex(0);
    setSnippets([]);

    if (anchors.length === 0) {
      setLoading(false);
      return;
    }

    const requestId = `${selectionKey}-${Date.now()}`;
    setLoading(true);

    const unsubscribe = onExtensionMessage((message) => {
      if (message.type === 'code_snippets' && message.requestId === requestId) {
        setSnippets(message.snippets);
        setLoading(false);
      }
    });

    postToExtension({
      type: 'request_code_snippets',
      requestId,
      anchors
    });

    return unsubscribe;
  }, [selectionKey, anchors]);

  const activeAnchor = anchors[activeIndex] ?? anchors[0] ?? null;
  const activeSnippet = snippets[activeIndex] ?? null;

  const diffStatus = diffContext?.nodeDiff?.status ?? diffContext?.edgeDiff?.status;
  const changeSummary =
    diffContext?.nodeDiff?.changeSummary ?? diffContext?.edgeDiff?.changeSummary;
  const changedFiles = diffContext?.nodeDiff?.changedFiles ?? [];

  const openFileDiff = (filePath: string) => {
    if (!diffContext) return;
    postToExtension({
      type: 'open_diff_in_ide',
      filePath,
      baseRef: diffContext.baseRef,
      headRef: diffContext.headRef
    });
  };

  return (
    <aside className="code-drawer" aria-label="Code Inspector">
      <div className="drawer-header">
        <div className="drawer-title-group">
          <div className="drawer-eyebrow">
            {selection.kind === 'node' ? (
              <>
                <span className={`kind-badge kind-${selection.node.kind}`}>
                  {selection.node.kind}
                </span>
                <span>Level {selection.node.level} Subsystem</span>
              </>
            ) : (
              <>
                <GitCommitHorizontal size={13} />
                <span>{selection.edge.flowType.toUpperCase()} FLOW</span>
              </>
            )}
            {diffStatus && (
              <span className={`diff-status-pill diff-status-${diffStatus}`}>
                {diffStatus}
              </span>
            )}
          </div>
          <h2 className="drawer-title">
            {selection.kind === 'node' ? selection.node.label : selection.edge.label}
          </h2>
        </div>

        <button
          type="button"
          className="btn btn-ghost"
          onClick={onClose}
          title="Close Code Inspector"
          aria-label="Close Code Inspector"
        >
          <X size={15} />
        </button>
      </div>

      {selection.kind === 'node' && (
        <div className="drawer-summary">{selection.node.summary}</div>
      )}

      {selection.kind === 'node' && getHostMode() === 'viewer' && (
        <div className="drawer-anchor-actions" style={{ padding: '0 16px 10px' }}>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => void copyPromptForAgent(buildQuizPrompt(selection.node), 'start the quiz')}
            title="Copies a prompt; paste it into your coding agent and it will quiz you on this component"
          >
            <Brain size={13} />
            Quiz me on this
          </button>
        </div>
      )}

      {diffContext && (changeSummary || changedFiles.length > 0) && (
        <div className="drawer-diff-section">
          <div className="drawer-diff-heading">
            <FileDiff size={13} />
            <span>
              PR Diff ({diffContext.baseRef} → {diffContext.headRef})
            </span>
          </div>

          {changeSummary && <div className="drawer-diff-summary">{changeSummary}</div>}

          {changedFiles.length > 0 && (
            <ul className="drawer-changed-files">
              {changedFiles.map((filePath) => (
                <li key={filePath} className="drawer-changed-file-item">
                  <button
                    type="button"
                    className="drawer-changed-file-btn"
                    onClick={() => openFileDiff(filePath)}
                    title={`Open side-by-side diff for ${filePath}`}
                  >
                    <span className="changed-file-path">{filePath}</span>
                    <span className="changed-file-action">Open Diff in IDE</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {anchors.length > 1 && (
        <div className="drawer-tabs" role="tablist">
          {anchors.map((anchor, index) => (
            <button
              key={`${anchor.filePath}:${anchor.startLine}-${anchor.endLine}:${index}`}
              type="button"
              role="tab"
              aria-selected={index === activeIndex}
              className={`drawer-tab${index === activeIndex ? ' active' : ''}`}
              onClick={() => setActiveIndex(index)}
            >
              <FileCode2 size={12} />
              <span>{anchor.symbolName ?? getBaseName(anchor.filePath)}</span>
              <span style={{ opacity: 0.7 }}>
                L{anchor.startLine}-{anchor.endLine}
              </span>
            </button>
          ))}
        </div>
      )}

      {activeAnchor ? (
        <>
          <div className="drawer-anchor-bar">
            <div className="anchor-meta">
              <div className="anchor-path" title={activeAnchor.filePath}>
                {activeAnchor.filePath}:{activeAnchor.startLine}-{activeAnchor.endLine}
              </div>
              {activeAnchor.note && <div className="anchor-note">{activeAnchor.note}</div>}
            </div>

            <div className="drawer-anchor-actions">
              {diffContext && (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => openFileDiff(activeAnchor.filePath)}
                  title={`Open git diff for ${activeAnchor.filePath}`}
                >
                  <FileDiff size={13} />
                  Open Diff in IDE
                </button>
              )}

              <button
                type="button"
                className="btn btn-primary"
                onClick={() =>
                  postToExtension({
                    type: 'open_in_ide',
                    anchor: activeAnchor
                  })
                }
              >
                <ExternalLink size={13} />
                {getHostMode() === 'viewer' ? 'Open in editor' : 'Open in IDE'}
              </button>
            </div>
          </div>

          <div className="drawer-code-body">
            {loading ? (
              <div className="drawer-empty">
                <Loader2 size={16} style={{ marginRight: 6, verticalAlign: 'middle' }} />
                Loading source snippet...
              </div>
            ) : activeSnippet?.error ? (
              <div className="drawer-error">{activeSnippet.error}</div>
            ) : activeSnippet ? (
              <HighlightedSnippet snippet={activeSnippet} />
            ) : (
              <div className="drawer-empty">No snippet returned for this code anchor.</div>
            )}
          </div>
        </>
      ) : (
        <div className="drawer-empty">This element has no linked code anchors.</div>
      )}
    </aside>
  );
}
