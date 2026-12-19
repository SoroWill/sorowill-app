import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { CodeEditor, detectLanguage, tokenizeCode } from '@/components/CodeEditor';

describe('CodeEditor (#963)', () => {
  it('auto-detects programming languages from code content', () => {
    expect(detectLanguage('interface User { name: string }')).toBe('typescript');
    expect(detectLanguage('def greet(name):\n  return f"hi {name}"')).toBe('python');
    expect(detectLanguage('fn main() { let mut x = 1; }')).toBe('rust');
    expect(detectLanguage('{"hello": "world"}')).toBe('json');
    expect(detectLanguage('SELECT id FROM users WHERE active = 1')).toBe('sql');
    expect(detectLanguage('')).toBe('plaintext');
  });

  it('displays line numbers synchronized with code lines', () => {
    render(<CodeEditor initialValue={'line 1\nline 2\nline 3'} />);

    const gutter = screen.getByTestId('code-line-numbers');
    expect(gutter).toHaveTextContent('123');

    const textarea = screen.getByRole('textbox', { name: /code input/i });
    fireEvent.change(textarea, { target: { value: 'a\nb\nc\nd' } });
    expect(gutter).toHaveTextContent('1234');
  });

  it('renders syntax highlighting tokens and allows manual language override', () => {
    const onChange = vi.fn();
    render(
      <CodeEditor
        initialValue={'const count = 42; // total'}
        onChange={onChange}
      />,
    );

    expect(screen.getByTestId('detected-language')).toHaveTextContent('javascript');
    const highlighted = screen.getByTestId('code-highlighted');
    expect(highlighted.querySelector('[data-token-type="keyword"]')).toHaveTextContent('const');
    expect(highlighted.querySelector('[data-token-type="number"]')).toHaveTextContent('42');
    expect(highlighted.querySelector('[data-token-type="comment"]')).toHaveTextContent('// total');

    const select = screen.getByRole('combobox', { name: /code language/i });
    fireEvent.change(select, { target: { value: 'python' } });
    expect(screen.getByTestId('detected-language')).toHaveTextContent('python');
  });

  it('tokenizes keywords, strings, numbers, and comments', () => {
    const tokens = tokenizeCode('const msg = "hi";', 'javascript');
    expect(tokens.some((t) => t.type === 'keyword' && t.value === 'const')).toBe(true);
    expect(tokens.some((t) => t.type === 'string' && t.value === '"hi"')).toBe(true);
  });
});
