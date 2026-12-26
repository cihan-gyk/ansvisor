'use client';

import { useRef, type ComponentProps } from 'react';
import { useTranslations } from 'next-intl';
import type { ExtraProps } from 'react-markdown';
import { CardImage } from '@/components/card-image';

const text = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim();
const noColon = (el: Element) => text(el).replace(/:$/, '');

/**
 * What the answer calls the table: the heading above it, or a line that is
 * only bold words ("**Top sources**"), nearest first; '' without one.
 */
export function tableHeading(table: Element): string {
  for (let el = table.previousElementSibling; el; el = el.previousElementSibling) {
    if (/^H[1-6]$/.test(el.tagName)) return text(el);
    const bold = el.tagName === 'P' && el.childElementCount === 1 && el.querySelector('strong');
    if (bold && noColon(bold) === noColon(el)) return noColon(bold);
    // Another table's heading isn't this one's.
    if (el.querySelector('table')) return '';
  }
  return '';
}

/**
 * A table in an answer, which can be saved as a picture (#3892). The icon
 * sits in the space above the table, so it takes no width in a narrow Chat
 * panel; a wide table scrolls by itself. The answer's own styles come along
 * into the picture with `prose`.
 */
export function AnswerTable({ node, children, ...props }: ComponentProps<'table'> & ExtraProps) {
  const t = useTranslations('cardImage');
  const card = useRef<HTMLDivElement>(null);
  const body = node?.children.find((el) => el.type === 'element' && el.tagName === 'tbody');
  const hasRows = body?.type === 'element' && body.children.some((el) => el.type === 'element');
  return (
    <div
      ref={card}
      data-card="box"
      data-slot="answer-table"
      className="prose prose-sm relative my-2 max-w-none pt-6 dark:prose-invert"
    >
      {hasRows && (
        <CardImage
          card="chat-table"
          title={() => (card.current && tableHeading(card.current)) || t('answer')}
          className="absolute end-0 top-0"
        />
      )}
      <div data-slot="table-container" className="overflow-x-auto">
        <table {...props} className="my-0!">
          {children}
        </table>
      </div>
    </div>
  );
}
