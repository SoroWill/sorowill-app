import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { MarkdownEditor } from '@/components/MarkdownEditor';

describe('MarkdownEditor (#962)', () => {
  it('renders live preview for headings, formatting, lists, and links', () => {
    render(
      <MarkdownEditor
        initialValue={'# Title\n\nHello **world** and *friends*\n\n- Item one\n- [Docs](https://example.com)'}
      />,
    );

    const preview = screen.getByTestId('markdown-preview');
    expect(preview.querySelector('h1')).toHaveTextContent('Title');
    expect(preview.querySelector('strong')).toHaveTextContent('world');
    expect(preview.querySelector('em')).toHaveTextContent('friends');
    expect(preview.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByRole('link', { name: 'Docs' })).toHaveAttribute('href', 'https://example.com');
  });

  it('inserts formatting via toolbar buttons', () => {
    const onChange = vi.fn();
    render(<MarkdownEditor initialValue="" onChange={onChange} />);

    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    expect(onChange).toHaveBeenCalledWith('**bold text**');
    expect(screen.getByTestId('markdown-preview').querySelector('strong')).toHaveTextContent('bold text');

    fireEvent.click(screen.getByRole('button', { name: 'Heading' }));
    expect(screen.getByRole('textbox', { name: /markdown input/i })).toHaveValue('**bold text**# Heading');
  });

  it('syntax-highlights fenced code blocks in the preview', () => {
    render(
      <MarkdownEditor
        initialValue={'```ts\nconst answer: number = 42;\n```'}
      />,
    );

    const preview = screen.getByTestId('markdown-preview');
    const highlighted = preview.querySelector('[data-testid="code-highlighted"]');
    expect(highlighted).toHaveAttribute('data-language', 'typescript');
    expect(highlighted?.querySelector('[data-token-type="keyword"]')).toHaveTextContent('const');
    expect(highlighted?.querySelector('[data-token-type="number"]')).toHaveTextContent('42');
  });

  it('switches between Write, Split, and Preview modes', () => {
    render(<MarkdownEditor initialValue="Hello" />);

    fireEvent.click(screen.getByRole('button', { name: 'write' }));
    expect(screen.getByRole('textbox', { name: /markdown input/i })).toBeInTheDocument();
    expect(screen.queryByTestId('markdown-preview')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'preview' }));
    expect(screen.queryByRole('textbox', { name: /markdown input/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('markdown-preview')).toBeInTheDocument();
  });
});
