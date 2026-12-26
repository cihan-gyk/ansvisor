import { useEffect, useRef, useState, type RefObject } from 'react';
import { FAQ_CHECK_SIZE, countFaqQuestions, type FaqPageRow } from '@/lib/content/faqs-client';

/** How long the list must rest before its rows are read: scrolling past reads nothing. */
const REST_MS = 300;

/**
 * How many questions the pages on screen answer already, read from the live
 * pages: only the rows in sight that weren't counted, 25 at a time, one
 * request after another. `rows` are the list as it was loaded; `listRef`
 * holds their elements, each with its address in `data-url`. Gives what was
 * read in this visit, by address. A refused request (too many of them) stops
 * the reading until another list is loaded.
 */
export function useLiveCounts({
  brandId,
  rows,
  enabled,
  listRef,
}: {
  brandId: string;
  rows: FaqPageRow[] | undefined;
  enabled: boolean;
  listRef: RefObject<HTMLElement | null>;
}): Readonly<Record<string, number>> {
  const [counts, setCounts] = useState<Record<string, number>>({});
  /** Asked already in this visit, answered or not: an unreadable page isn't asked twice. */
  const asked = useRef(new Set<string>());

  useEffect(() => {
    if (!enabled || !rows || !listRef.current) return;
    const wanted = new Set(
      rows
        .filter((r) => (r.existing === null || r.recheck) && !asked.current.has(r.url))
        .map((r) => r.url),
    );
    if (!wanted.size) return;
    const inSight = new Set<string>();
    let live = true;
    let reading = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const read = async () => {
      if (!live || reading) return;
      const urls = [...inSight].filter((url) => wanted.has(url)).slice(0, FAQ_CHECK_SIZE);
      if (!urls.length) return;
      reading = true;
      for (const url of urls) {
        wanted.delete(url);
        asked.current.add(url);
      }
      const result = await countFaqQuestions(brandId, urls);
      reading = false;
      if (!result.ok) {
        for (const url of urls) asked.current.delete(url);
        return stop();
      }
      const known = Object.entries(result.value.counts).filter(
        (entry): entry is [string, number] => entry[1] !== null,
      );
      if (known.length) setCounts((now) => ({ ...now, ...Object.fromEntries(known) }));
      void read();
    };
    const observer = new IntersectionObserver((entries) => {
      for (const { target, isIntersecting } of entries) {
        const url = (target as HTMLElement).dataset.url ?? '';
        if (isIntersecting) inSight.add(url);
        else inSight.delete(url);
      }
      clearTimeout(timer);
      timer = setTimeout(() => void read(), REST_MS);
    });
    const stop = () => {
      live = false;
      clearTimeout(timer);
      observer.disconnect();
    };
    for (const row of listRef.current.querySelectorAll('[data-url]')) observer.observe(row);
    return stop;
  }, [brandId, rows, enabled, listRef]);

  return counts;
}
