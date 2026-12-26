/**
 * The weekly link check's one issue (.github/workflows/links.yml): opened when
 * links are broken, rewritten the next weeks, closed once nothing is.
 */

export const TITLE = 'Broken links in the docs';
const BOT = 'github-actions[bot]';
/** GitHub takes 65,536 characters; the rest is left for the text around. */
const MAX_LIST = 55_000;

/** As code, so an address can't mention people or format the issue. */
const code = (text) => `\`${text.replace(/[`\r\n]/g, ' ')}\``;

export function issueBody(broken, runUrl) {
  const rows = broken.map((l) => `- [ ] ${code(l.url)}: ${l.reason.replaceAll('@', '')}\n  ${l.where.map(code).join(', ')}`);
  const kept = [];
  let length = 0;
  for (const row of rows) {
    length += row.length + 1;
    if (length > MAX_LIST) break;
    kept.push(row);
  }
  const more = rows.length - kept.length;
  return [
    `The weekly check found ${broken.length} broken ${broken.length === 1 ? 'link' : 'links'} in the README, the contributing guide, \`docs/\` and \`help/\`:`,
    '',
    ...kept,
    ...(more ? ['', `…and ${more} more, in the run's log.`] : []),
    '',
    `Try it with \`node scripts/links/check.mjs --external\`. A link that only works signed in belongs in \`.linkcheckignore\`. The next weekly run rewrites this list and closes the issue once nothing is broken. [This run](${runUrl})`,
  ].join('\n');
}

export async function syncIssue({ github, repo, broken, runUrl }) {
  // Only the bot's own issue: anyone can open one with the same title.
  const open = await github.paginate(github.rest.issues.listForRepo, { ...repo, state: 'open', per_page: 100 });
  const issue = open.find((i) => !i.pull_request && i.title === TITLE && i.user?.login === BOT);
  if (broken.length === 0) {
    if (!issue) return 'nothing broken';
    await github.rest.issues.update({ ...repo, issue_number: issue.number, state: 'closed', state_reason: 'completed' });
    return `closed #${issue.number}`;
  }
  const body = issueBody(broken, runUrl);
  if (issue) {
    await github.rest.issues.update({ ...repo, issue_number: issue.number, body });
    return `updated #${issue.number}`;
  }
  const { data } = await github.rest.issues.create({ ...repo, title: TITLE, body, labels: ['documentation'] });
  return `opened #${data.number}`;
}
