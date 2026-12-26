import { describe, expect, it } from 'vitest';
import { htmlToBlocks } from './strapi-blocks.js';

/** The page's HTML as Strapi's Rich text (Blocks) (#2159). */

const text = (value, marks = {}) => ({ type: 'text', text: value, ...marks });

describe('htmlToBlocks', () => {
  it('turns headings, paragraphs, links and quotes into blocks', () => {
    expect(
      htmlToBlocks(
        '<h2>Why</h2><p>It is <strong>smooth</strong>, see <a href="https://a.example/x">this</a>.</p><blockquote><p>One</p><p>Two</p></blockquote><hr>',
      ).blocks,
    ).toEqual([
      { type: 'heading', level: 2, children: [text('Why')] },
      {
        type: 'paragraph',
        children: [
          text('It is '),
          text('smooth', { bold: true }),
          text(', see '),
          { type: 'link', url: 'https://a.example/x', children: [text('this')] },
          text('.'),
        ],
      },
      { type: 'quote', children: [text('One'), text('\n'), text('Two')] },
    ]);
  });

  it('keeps an inner list beside the item it follows', () => {
    expect(htmlToBlocks('<ol><li>A<ul><li>B</li></ul></li><li>C</li></ol>').blocks).toEqual([
      {
        type: 'list',
        format: 'ordered',
        children: [
          { type: 'list-item', children: [text('A')] },
          {
            type: 'list',
            format: 'unordered',
            indentLevel: 1,
            children: [{ type: 'list-item', children: [text('B')] }],
          },
          { type: 'list-item', children: [text('C')] },
        ],
      },
    ]);
  });

  it('sends a table as a list, counts the images left out, and is never empty', () => {
    const { blocks, images } = htmlToBlocks(
      '<table><tr><th>Bean</th><th>Roast</th></tr><tr><td>Kona<img src="https://x/k.png"></td><td>Dark</td></tr></table><img src="https://x/y.png">',
    );
    expect(images).toBe(2);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].children[0].children.map((c) => c.text).join('')).toBe(
      'Bean: Kona · Roast: Dark',
    );
    expect(htmlToBlocks('').blocks).toEqual([{ type: 'paragraph', children: [text('')] }]);
  });
});
