import * as cheerio from 'cheerio';
import { htmlToRichText } from './contentful-richtext.js';
import { tableAsList } from './webflow-items.js';

/**
 * The page's HTML as Strapi's Rich text (Blocks) (#2159): headings,
 * paragraphs, lists, quotes, links and bold, italic, underline and code.
 * Read through Contentful's Rich Text (contentful-richtext.js), whose tree
 * is nearly the same. Blocks has no tables or rules: a table goes as a
 * list, a row an item, as in Webflow. Images aren't sent (Blocks takes one
 * from Strapi's own media library only): they're counted.
 */

const textOf = (node) => ({
  type: 'text',
  text: node.value,
  ...Object.fromEntries((node.marks ?? []).map((mark) => [mark.type, true])),
});

/** Inline nodes: text and links; never empty, as Blocks wants a text in each. */
function inline(nodes) {
  const out = nodes.map((node) =>
    node.nodeType === 'hyperlink'
      ? { type: 'link', url: node.data.uri, children: node.content.map(textOf) }
      : textOf(node),
  );
  return out.length ? out : [{ type: 'text', text: '' }];
}

/** Several paragraphs as one line of inline nodes, a line break between them. */
const joined = (paragraphs) =>
  inline(
    paragraphs.flatMap((p, i) =>
      i ? [{ nodeType: 'text', value: '\n', marks: [] }, ...p.content] : p.content,
    ),
  );

/** A list, its inner lists beside the items they follow, as Blocks keeps them. */
function listOf(node, indentLevel = 0) {
  const children = node.content.flatMap((item) => {
    const paragraphs = item.content.filter((n) => n.nodeType === 'paragraph');
    const lists = item.content.filter((n) => /-list$/.test(n.nodeType));
    return [
      { type: 'list-item', children: joined(paragraphs) },
      ...lists.map((list) => listOf(list, indentLevel + 1)),
    ];
  });
  return {
    type: 'list',
    format: node.nodeType === 'ordered-list' ? 'ordered' : 'unordered',
    ...(indentLevel ? { indentLevel } : {}),
    children,
  };
}

function blockOf(node) {
  const heading = /^heading-(\d)$/.exec(node.nodeType);
  if (heading) {
    return { type: 'heading', level: Number(heading[1]), children: inline(node.content) };
  }
  if (node.nodeType === 'paragraph') return { type: 'paragraph', children: inline(node.content) };
  if (/-list$/.test(node.nodeType)) return listOf(node);
  if (node.nodeType === 'blockquote') return { type: 'quote', children: joined(node.content) };
  return null;
}

/** @returns {{ blocks: object[], images: number }} */
export function htmlToBlocks(html) {
  const $ = cheerio.load(String(html ?? ''), null, false);
  // A table's list keeps no images: counted before.
  const inTables = $('table img').length;
  // Inner tables first: a cell holding one reads it as its list.
  for (const table of $('table').toArray().reverse()) tableAsList($, table);
  const { document, images } = htmlToRichText($.html());
  return { blocks: document.content.map(blockOf).filter(Boolean), images: images + inTables };
}
