/** Addresses one pasted list adds, at most (the server's ADD_SIZE). */
export const FAQ_ADD_SIZE = 200;

/**
 * The addresses in what a person pasted: one per line, or separated by commas
 * or spaces. A comma inside an address stays: it only separates before a
 * space, http(s)://, www. or the list's own domain (`site`, or the first
 * address's).
 */
export function splitAddresses(text: string, site: string | null = null): string[] {
  const words = text.split(/[\s,;]*\s[\s,;]*/).map((w) => w.replace(/^[,;]+|[,;]+$/g, ''));
  const first = words.find(Boolean) ?? '';
  const hosts = [site, first.replace(/^https?:\/\//i, '').split(/[/?#,;]/)[0]]
    .filter((host): host is string => !!host && host.includes('.'))
    .map((host) => host.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const next = ['https?:\\/\\/', 'www\\.', ...hosts.map((host) => `${host}(?:[/?#,;]|$)`)];
  const separator = new RegExp(`[,;]+(?=${next.join('|')})`, 'i');
  return words.flatMap((word) => word.split(separator)).filter(Boolean);
}
