'use client';

import { useMemo, useState } from 'react';

export type CodeLanguage =
  | 'typescript'
  | 'javascript'
  | 'python'
  | 'rust'
  | 'json'
  | 'html'
  | 'css'
  | 'sql'
  | 'plaintext';

export type TokenType = 'keyword' | 'string' | 'comment' | 'number' | 'type' | 'plain';

export interface CodeToken {
  type: TokenType;
  value: string;
}

export interface CodeEditorProps {
  /** Controlled code value. */
  value?: string;
  /** Initial code value when uncontrolled. */
  initialValue?: string;
  /** Language mode, or 'auto' to detect from content. */
  language?: CodeLanguage | 'auto';
  /** Whether to display the line number gutter. */
  showLineNumbers?: boolean;
  /** Whether the editor is read-only. */
  readOnly?: boolean;
  /** Called when code content changes. */
  onChange?: (value: string) => void;
  className?: string;
}

export const SUPPORTED_LANGUAGES: { id: CodeLanguage; label: string }[] = [
  { id: 'typescript', label: 'TypeScript' },
  { id: 'javascript', label: 'JavaScript' },
  { id: 'python', label: 'Python' },
  { id: 'rust', label: 'Rust' },
  { id: 'json', label: 'JSON' },
  { id: 'html', label: 'HTML' },
  { id: 'css', label: 'CSS' },
  { id: 'sql', label: 'SQL' },
  { id: 'plaintext', label: 'Plain Text' },
];

const KEYWORDS_BY_LANG: Record<CodeLanguage, Set<string>> = {
  typescript: new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while',
    'import', 'export', 'from', 'type', 'interface', 'extends', 'implements',
    'async', 'await', 'new', 'class', 'true', 'false', 'null', 'undefined',
  ]),
  javascript: new Set([
    'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while',
    'import', 'export', 'from', 'async', 'await', 'new', 'class', 'true',
    'false', 'null', 'undefined',
  ]),
  python: new Set([
    'def', 'return', 'if', 'elif', 'else', 'for', 'while', 'import', 'from',
    'as', 'class', 'with', 'pass', 'True', 'False', 'None', 'in', 'not', 'and', 'or',
  ]),
  rust: new Set([
    'fn', 'let', 'mut', 'pub', 'struct', 'enum', 'impl', 'trait', 'use', 'mod',
    'return', 'if', 'else', 'match', 'for', 'while', 'loop', 'true', 'false', 'Self',
  ]),
  json: new Set(['true', 'false', 'null']),
  html: new Set([]),
  css: new Set(['important', 'media', 'keyframes', 'from', 'to']),
  sql: new Set([
    'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET',
    'DELETE', 'CREATE', 'TABLE', 'JOIN', 'ON', 'AND', 'OR', 'ORDER', 'BY',
    'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set',
    'delete', 'create', 'table', 'join', 'on', 'and', 'or', 'order', 'by',
  ]),
  plaintext: new Set([]),
};

const TYPE_WORDS = new Set([
  'string', 'number', 'boolean', 'void', 'unknown', 'never', 'Promise',
  'Record', 'Array', 'u32', 'u64', 'i32', 'i64', 'usize', 'str', 'String',
  'Vec', 'Option', 'Result', 'int', 'float', 'bool', 'dict', 'list',
]);

export function detectLanguage(code: string): CodeLanguage {
  const trimmed = code.trim();
  if (!trimmed) return 'plaintext';

  if (
    (trimmed.startsWith('{') || trimmed.startsWith('[')) &&
    (trimmed.endsWith('}') || trimmed.endsWith(']'))
  ) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // Not valid JSON; continue checking other languages.
    }
  }

  if (/<!DOCTYPE\s+html|<html[\s>]|<(div|span|section|main|header|footer|p|h1)\b/i.test(trimmed)) {
    return 'html';
  }

  if (/\b(SELECT|INSERT\s+INTO|CREATE\s+TABLE|UPDATE\s+\w+\s+SET)\b/i.test(trimmed)) {
    return 'sql';
  }

  if (/\b(fn\s+\w+|let\s+mut\s+|impl\s+\w+|pub\s+(fn|struct|enum))\b/.test(trimmed)) {
    return 'rust';
  }

  if (/\bdef\s+\w+\s*\(|\belif\b|if\s+__name__\s*==|\bprint\s*\(/.test(trimmed)) {
    return 'python';
  }

  if (/\b(interface|type)\s+\w+|:\s*(string|number|boolean|unknown|void)\b/.test(trimmed)) {
    return 'typescript';
  }

  if (/\b(const|let|var|function)\b|=>|console\.log\s*\(/.test(trimmed)) {
    return 'javascript';
  }

  if (/[.#]?[\w-]+\s*\{[^}]*:\s*[^;]+;/.test(trimmed)) {
    return 'css';
  }

  return 'plaintext';
}

export function tokenizeCode(code: string, language: CodeLanguage): CodeToken[] {
  if (!code) return [];
  if (language === 'plaintext') {
    return [{ type: 'plain', value: code }];
  }

  const keywords = KEYWORDS_BY_LANG[language];
  const tokenPattern =
    /(\/\/[^\n]*|#[^\n]*|--[^\n]*|\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;

  const tokens: CodeToken[] = [];
  let lastIndex = 0;

  for (const match of code.matchAll(tokenPattern)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      tokens.push({ type: 'plain', value: code.slice(lastIndex, idx) });
    }

    const text = match[0];
    let type: TokenType = 'plain';

    if (
      text.startsWith('//') ||
      text.startsWith('/*') ||
      text.startsWith('<!--') ||
      (language === 'python' && text.startsWith('#')) ||
      (language === 'sql' && text.startsWith('--'))
    ) {
      type = 'comment';
    } else if (text.startsWith('"') || text.startsWith("'") || text.startsWith('`')) {
      type = 'string';
    } else if (/^\d/.test(text)) {
      type = 'number';
    } else if (keywords.has(text)) {
      type = 'keyword';
    } else if (TYPE_WORDS.has(text)) {
      type = 'type';
    }

    tokens.push({ type, value: text });
    lastIndex = idx + text.length;
  }

  if (lastIndex < code.length) {
    tokens.push({ type: 'plain', value: code.slice(lastIndex) });
  }

  return tokens;
}

const TOKEN_CLASS_MAP: Record<TokenType, string> = {
  keyword: 'font-semibold text-purple-600 dark:text-purple-400',
  string: 'text-emerald-600 dark:text-emerald-400',
  comment: 'italic text-slate-400 dark:text-slate-500',
  number: 'text-amber-600 dark:text-amber-400',
  type: 'text-sky-600 dark:text-sky-400',
  plain: '',
};

/**
 * Renders syntax-highlighted code tokens inside a `<code>` element.
 */
export function HighlightedCode({
  code,
  language,
}: {
  code: string;
  language: CodeLanguage;
}) {
  const tokens = useMemo(() => tokenizeCode(code, language), [code, language]);

  return (
    <code className="font-mono text-xs leading-5" data-testid="code-highlighted" data-language={language}>
      {tokens.map((token, index) => (
        <span
          key={index}
          data-token-type={token.type}
          className={TOKEN_CLASS_MAP[token.type]}
        >
          {token.value}
        </span>
      ))}
    </code>
  );
}

/**
 * Code editor with automatic language detection, syntax highlighting, and line numbers.
 */
export function CodeEditor({
  value,
  initialValue = '',
  language = 'auto',
  showLineNumbers = true,
  readOnly = false,
  onChange,
  className = '',
}: CodeEditorProps) {
  const [internalValue, setInternalValue] = useState(initialValue);
  const [selectedLanguage, setSelectedLanguage] = useState<CodeLanguage | 'auto'>(language);

  const code = value !== undefined ? value : internalValue;
  const resolvedLanguage =
    selectedLanguage === 'auto' ? detectLanguage(code) : selectedLanguage;

  const lines = useMemo(() => code.split('\n'), [code]);

  const handleCodeChange = (next: string) => {
    if (value === undefined) {
      setInternalValue(next);
    }
    onChange?.(next);
  };

  return (
    <div
      className={`w-full overflow-hidden rounded-xl border border-black/10 bg-white text-slate-900 shadow-sm dark:border-white/15 dark:bg-slate-900 dark:text-slate-100 ${className}`}
      data-testid="code-editor"
    >
      <div className="flex items-center justify-between border-b border-black/10 bg-slate-50 px-3 py-2 dark:border-white/10 dark:bg-slate-800/70">
        <div className="flex items-center gap-2">
          <span
            className="rounded bg-will-purple/15 px-2 py-0.5 text-xs font-medium text-will-purple dark:text-indigo-300"
            data-testid="detected-language"
          >
            {resolvedLanguage}
          </span>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            {lines.length} {lines.length === 1 ? 'line' : 'lines'}
          </span>
        </div>

        <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
          Language
          <select
            value={selectedLanguage}
            onChange={(e) => setSelectedLanguage(e.target.value as CodeLanguage | 'auto')}
            aria-label="Code language"
            className="rounded border border-black/15 bg-white px-2 py-1 text-xs dark:border-white/15 dark:bg-slate-900"
          >
            <option value="auto">Auto ({detectLanguage(code)})</option>
            {SUPPORTED_LANGUAGES.map((lang) => (
              <option key={lang.id} value={lang.id}>
                {lang.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="grid grid-cols-1 divide-y divide-black/10 md:grid-cols-2 md:divide-x md:divide-y-0 dark:divide-white/10">
        <div className="flex">
          {showLineNumbers && (
            <div
              className="select-none border-r border-black/10 bg-slate-50 px-2.5 py-3 text-right font-mono text-xs leading-5 text-slate-400 dark:border-white/10 dark:bg-slate-800/40 dark:text-slate-500"
              data-testid="code-line-numbers"
              aria-hidden="true"
            >
              {lines.map((_, idx) => (
                <div key={idx}>{idx + 1}</div>
              ))}
            </div>
          )}

          <textarea
            value={code}
            onChange={(e) => handleCodeChange(e.target.value)}
            readOnly={readOnly}
            spellCheck={false}
            aria-label="Code input"
            rows={Math.max(6, lines.length)}
            className="w-full resize-y bg-transparent p-3 font-mono text-xs leading-5 focus:outline-none"
          />
        </div>

        <pre className="overflow-x-auto bg-slate-50/60 p-3 dark:bg-slate-950/40">
          <HighlightedCode code={code} language={resolvedLanguage} />
        </pre>
      </div>
    </div>
  );
}
