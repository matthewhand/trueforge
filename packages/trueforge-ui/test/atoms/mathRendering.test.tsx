import { render } from '@testing-library/react';
import katex from 'katex';
import ReactMarkdown from 'react-markdown';
import rehypeKatex from 'rehype-katex';
import remarkMath from 'remark-math';
import { describe, expect, it } from 'vitest';

describe('KaTeX dependency compatibility', () => {
  it('renders a fraction and root with the selected KaTeX release', () => {
    expect(katex.version).toBe('0.18.2');
    const formula = String.raw`\frac{1}{2} + \sqrt{9}`;
    const html = katex.renderToString(formula, { throwOnError: true, output: 'htmlAndMathml' });
    const document = new DOMParser().parseFromString(html, 'text/html');

    expect(document.querySelector('.katex-html')).not.toBeNull();
    expect(document.querySelector('math mfrac')).not.toBeNull();
    expect(document.querySelector('math msqrt')).not.toBeNull();
    expect(document.querySelector('annotation[encoding="application/x-tex"]')?.textContent).toBe(formula);
  });

  it('renders inline and display math through the real remark and rehype plugins', () => {
    const inline = 'x^2 + 1';
    const display = String.raw`\frac{1}{2} + \sqrt{9}`;
    const markdown = `Inline $${inline}$.\n\n$$\n${display}\n$$`;
    const { container } = render(
      <ReactMarkdown remarkPlugins={[remarkMath]} rehypePlugins={[[rehypeKatex, { throwOnError: true }]]}>
        {markdown}
      </ReactMarkdown>,
    );

    expect(container.querySelectorAll('.katex')).toHaveLength(2);
    expect(container.querySelectorAll('.katex-display')).toHaveLength(1);
    expect(container.querySelector('.katex-error')).toBeNull();
    expect(
      Array.from(container.querySelectorAll('annotation[encoding="application/x-tex"]'), node => node.textContent),
    ).toEqual([inline, display]);
  });
});
