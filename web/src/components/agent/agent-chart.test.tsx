import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import messages from '../../../messages/en.json';
import { CardImageScope } from '@/components/card-image';
import { AgentChart, type AgentChartSpec } from './agent-chart';

/** A chart in an answer has one icon, with the picture and the chart's SVG in one menu (#3892). */

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT =
  true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    },
  );
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  document.body.innerHTML = '';
  vi.unstubAllGlobals();
});

const spec: AgentChartSpec = {
  type: 'bar',
  title: 'Mentions by platform',
  data: [{ x: 'ChatGPT', y: 4 }],
  xKey: 'x',
  series: [{ key: 'y', label: 'Mentions' }],
};
const show = (done: boolean) =>
  act(async () =>
    root.render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <CardImageScope range="">
          <AgentChart spec={spec} done={done} />
        </CardImageScope>
      </NextIntlClientProvider>,
    ),
  );

it('offers one menu once the chart is whole', async () => {
  await show(false);
  expect(container.querySelector('button')).toBeNull();
  await show(true);
  const buttons = container.querySelectorAll('button');
  expect(buttons).toHaveLength(1);
  await act(async () => buttons[0].click());
  const items = Array.from(document.querySelectorAll('[role="menuitem"]'), (el) => el.textContent);
  expect(items).toContain('Download PNG');
  expect(items).toContain('Chart as SVG');
});
