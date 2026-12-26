import { describe, expect, it } from 'vitest';
import { splitAddresses } from './faq-addresses';

const one = 'https://brewline.example/one';
const two = 'https://brewline.example/two';

describe('splitAddresses', () => {
  it('reads one per line, and commas, semicolons or spaces between them', () => {
    for (const between of ['\n', '\r\n\r\n', ', ', ',', ';', ' ', ' ,\n', '\t']) {
      expect(splitAddresses(` ${one}${between}${two}\n`)).toEqual([one, two]);
    }
    expect(splitAddresses(' \n, ')).toEqual([]);
  });

  it('reads addresses without https://', () => {
    expect(splitAddresses('brewline.example/one,brewline.example/two')).toHaveLength(2);
    expect(splitAddresses('www.brewline.example/a,brewline.example/b', 'brewline.example')).toEqual(
      ['www.brewline.example/a', 'brewline.example/b'],
    );
  });

  it('keeps a comma that is part of an address', () => {
    expect(splitAddresses(`${one},black,2-cups\n${two}`)).toEqual([`${one},black,2-cups`, two]);
  });
});
