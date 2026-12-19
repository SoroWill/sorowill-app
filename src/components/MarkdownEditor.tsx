'use client';

import { type ReactNode, useRef, useState } from 'react';
import {
  type CodeLanguage,
  HighlightedCode,
  SUPPORTED_LANGUAGES,
  detectLanguage,
} from './CodeEditor';

export type MarkdownViewMode = 'split' | 'write' | 'preview';

export interface MarkdownEditorProps {
  /** Controlled markdown value. */
  value?: string;
  /** Initial markdown value when uncontrolled. */
  initialValue?: string;
  /** Initial view mode. */
  initialViewMode?: MarkdownViewMode;
  /** Placeholder text for the markdown textarea. */
  placeholder?: string;
  /** Called whenever markdown content changes. */
  onChange?: (value: string) => void;
  className?: string;
}

interface ToolbarAction {
  id: string;
  label: string;
  prefix: string;
  suffix: string;
  placeholder: string;
}

const TOOLBAR_ACTIONS: ToolbarAction[] = [
  { id: 'bold', label: 'Bold', prefix: '**', suffix: '**', placeholder: 'bold text' },
  { id: 'italic', label: 'Italic', prefix: '*', suffix: '*', placeholder: 'italic text' },
  { id: 'heading', label: 'Heading', prefix: '# ', suffix: '', placeholder: 'Heading' },
  { id: 'code', label: 'Code', prefix: '`', suffix: '`', placeholder: 'code' },
  {
    id: 'code-block',
    label: 'Code Block',
    prefix: '```ts\n',
    suffix: '\n```',
    placeholder: 'const x = 1;',
  },
  { id: 'link', label: 'Link', prefix: '[', suffix: '](https://example.com)', placeholder: 'link text' },
  { id: 'list', label: 'List', prefix: '- ', suffix: '', placeholder: 'List item' },
];

const SUPPORTED_LANG_IDS = new Set<string>(SUPPORTED_LANGUAGES.map((l) => l.id));

function resolveFenceLanguage(hint: string, code: string): CodeLanguage {
  const normalized = hint.trim().toLowerCase();
  if (normalized === 'ts') return 'typescript';
  if (normalized === 'js') return 'javascript';
  if (normalized === 'py') return 'python';
  if (normalized === 'rs') return 'rust';
  if (SUPPORTED_LANG_IDS.has(normalized)) {
    return normalized as CodeLanguage;
  }
  return detectLanguage(code);
}

function isSafeUrl(url: string): boolean {
  const trimmed = url.trim();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/')
  );
}

function renderInlineMarkdown(text: string): ReactNode[] {
  const pattern = /(\*\*[^*]+\*\*|\*[^*]+\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let key = 0;

  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      nodes.push(text.slice(lastIndex, idx));
    }

    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="rounded bg-slate-200/80 px-1 py-0.5 font-mono text-xs dark:bg-slate-800"
        >
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      if (linkMatch && isSafeUrl(linkMatch[2])) {
        nodes.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            className="text-will-purple underline hover:opacity-80 dark:text-indigo-300"
          >
            {linkMatch[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }

    lastIndex = idx + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function renderMarkdownBlocks(markdown: string): ReactNode[] {
  const lines = markdown.split('\n');
  const elements: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim().startsWith('```')) {
      const langHint = line.trim().slice(3);
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      const code = codeLines.join('\n');
      const language = resolveFenceLanguage(langHint, code);
      elements.push(
        <pre
          key={key++}
          className="my-2 overflow-x-auto rounded-lg border border-black/10 bg-slate-100 p-3 dark:border-white/10 dark:bg-slate-950"
        >
          <HighlightedCode code={code} language={language} />
        </pre>,
      );
      i++;
      continue;
    }

    if (line.startsWith('### ')) {
      elements.push(
        <h3 key={key++} className="mt-3 mb-1 text-base font-semibold">
          {renderInlineMarkdown(line.slice(4))}
        </h3>,
      );
    } else if (line.startsWith('## ')) {
      elements.push(
        <h2 key={key++} className="mt-3 mb-1 text-lg font-semibold">
          {renderInlineMarkdown(line.slice(3))}
        </h2>,
      );
    } else if (line.startsWith('# ')) {
      elements.push(
        <h1 key={key++} className="mt-3 mb-1.5 text-xl font-bold">
          {renderInlineMarkdown(line.slice(2))}
        </h1>,
      );
    } else if (line.startsWith('> ')) {
      elements.push(
        <blockquote
          key={key++}
          className="my-2 border-l-4 border-will-purple pl-3 text-slate-600 italic dark:text-slate-300"
        >
          {renderInlineMarkdown(line.slice(2))}
        </blockquote>,
      );
    } else if (/^[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^[-*]\s+/, ''));
        i++;
      }
      elements.push(
        <ul key={key++} className="my-2 list-disc space-y-1 pl-5">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item)}</li>
          ))}
        </ul>,
      );
      continue;
    } else if (line.trim() !== '') {
      elements.push(
        <p key={key++} className="my-1.5 leading-relaxed">
          {renderInlineMarkdown(line)}
        </p>,
      );
    }

    i++;
  }

  return elements;
}

/**
 * Markdown editor with formatting toolbar, live preview, and syntax-highlighted code blocks.
 */
export function MarkdownEditor({
  value,
  initialValue = '',
  initialViewMode = 'split',
  placeholder = 'Write markdown here...',
  onChange,
  className = '',
}: MarkdownEditorProps) {
  const [internalValue, setInternalValue] = useState(initialValue);
  const [viewMode, setViewMode] = useState<MarkdownViewMode>(initialViewMode);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const markdown = value !== undefined ? value : internalValue;

  const updateMarkdown = (next: string) => {
    if (value === undefined) {
      setInternalValue(next);
    }
    onChange?.(next);
  };

  const applyToolbarAction = (action: ToolbarAction) => {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? markdown.length;
    const end = textarea?.selectionEnd ?? markdown.length;
    const selected = markdown.slice(start, end) || action.placeholder;

    const next =
      markdown.slice(0, start) +
      action.prefix +
      selected +
      action.suffix +
      markdown.slice(end);

    updateMarkdown(next);
  };

  return (
    <div
      className={`w-full overflow-hidden rounded-xl border border-black/10 bg-white text-slate-900 shadow-sm dark:border-white/15 dark:bg-slate-900 dark:text-slate-100 ${className}`}
      data-testid="markdown-editor"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-black/10 bg-slate-50 px-3 py-2 dark:border-white/10 dark:bg-slate-800/70">
        <div className="flex flex-wrap gap-1" role="toolbar" aria-label="Markdown formatting">
          {TOOLBAR_ACTIONS.map((action) => (
            <button
              key={action.id}
              type="button"
              onClick={() => applyToolbarAction(action)}
              className="rounded border border-black/10 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 dark:border-white/15 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              {action.label}
            </button>
          ))}
        </div>

        <div className="flex rounded-lg bg-slate-200/70 p-0.5 dark:bg-slate-900" role="group" aria-label="View mode">
          {(['write', 'split', 'preview'] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setViewMode(mode)}
              aria-pressed={viewMode === mode}
              className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition ${
                viewMode === mode
                  ? 'bg-will-purple text-white'
                  : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
              }`}
            >
              {mode}
            </button>
          ))}
        </div>
      </div>

      <div
        className={`grid grid-cols-1 ${
          viewMode === 'split' ? 'md:grid-cols-2 md:divide-x md:divide-black/10 dark:md:divide-white/10' : ''
        }`}
      >
        {viewMode !== 'preview' && (
          <textarea
            ref={textareaRef}
            value={markdown}
            onChange={(e) => updateMarkdown(e.target.value)}
            placeholder={placeholder}
            aria-label="Markdown input"
            rows={10}
            className="w-full resize-y bg-transparent p-3 font-mono text-sm focus:outline-none"
          />
        )}

        {viewMode !== 'write' && (
          <div
            className="min-h-[12rem] p-3 text-sm"
            data-testid="markdown-preview"
            aria-label="Markdown preview"
          >
            {markdown.trim() ? (
              renderMarkdownBlocks(markdown)
            ) : (
              <p className="text-slate-400 dark:text-slate-500">Nothing to preview yet.</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
