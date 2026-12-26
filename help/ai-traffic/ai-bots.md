---
title: See which AI bots read your site
route: /dashboard/traffic
keywords: [ai bots, crawlers, gptbot, claudebot, perplexitybot, cloudflare, vercel, access log, log file, webhook, nginx, apache, iis, w3c, caddy]
synonyms: [bot secret, new settings, waiting for ai bot, bot errors, blocked bots, bot 403, bot logs, ai crawlers, who crawls my site, bot traffic, upload server logs, log shipper]
plan: growth
updated: 2026-12-26
last_checked: 2026-11-30
owner: Cihan
app_version: 0.3.0
approved: true
sources: [docs/guides/ai-traffic-analytics.mdx]
---
The **AI bots reading your site** section, on the **AI bots** tab of **AI Traffic & Revenue**, shows which AI bots read your pages, from your own Cloudflare, Vercel or any server's logs. Only verified bots count: the bot's name and its operator's published addresses must both match. Today that's the bots of OpenAI, Anthropic, Perplexity, DuckDuckGo and Mistral.

## What the section shows

- **Where AI bots get stuck**: pages where a bot got an error instead of your page.
- **By bot type**: hits, pages read and last seen for **Training**, **Search index** and **User fetch**, with the bots under each.
- **Pages AI bots read**: hits per page, and when each type last read it.
- **The search-bot alert**: pages AI answers cited in the last 30 days that no AI search bot read in that time. It starts 30 days after the first AI-bot request, and pauses when the bot data doesn't cover the last 30 days or the month's cap was reached.

## Where AI bots get stuck

Each row is a page, a bot type and an error: **Blocked** (401, 403, 429), **Not found** (404, 410) or **Server error** (5xx). User fetch comes first, because a person was asking an AI at that moment. Click a row to see what the error means and how to fix it.

**Add** creates an action in the Action Center. A page leaves the list when a bot of the same type reads it again; for a missing page, following your redirect counts too. The action then closes by itself at the next nightly check, or with **Check now** on its task.

## When errors can't show

The list needs the status code of each request. When some or all requests come without one, the card says so; add the status field to the log your server sends. Requests past the monthly limit are only counted, so their errors aren't listed. With the Cloudflare Worker, bots your Cloudflare firewall stops never reach it, so they aren't listed either. Detailed requests are kept for 90 days.

## Connect AI bots

On the **AI bots** tab, pick where your site runs, such as **Cloudflare**, **Vercel** or **WordPress**: only the ways that fit it open, and **Show all ways** lists the rest. **Connect** on the **AI bots** card, on the **Overview** tab, opens them all. Each option says what it costs on your own bill before you connect, and none of them changes your site's speed. Only admins and managers can connect a source.

Click **Create connection** and follow the numbered steps. Copy the settings right away: the secret in them isn't shown again. If you lose it, get new settings (see below).

## If you don't know where your site runs

Click **I'm not sure** on the **AI bots** tab. It gives you a text to copy and send to whoever manages your site, with a link to the setup guide. Some hosted site builders don't share their logs, so nothing can be connected there.

## While you wait for the first AI bot

Until an AI bot comes through a connection, the tab shows what is done, what to check where your site runs, and what comes next, for your newest connection. Ansvisor records only verified AI bots, so it can't tell a setup that isn't finished from a site no AI bot has visited yet.

**Upload log** reads an access log from the last 7 days, so you can see its AI bots without waiting.

## Get new settings for a connection

If you lost a connection's secret before its first AI bot, click **Get new settings** on the waiting card and confirm. You get a new secret and new settings, and the old connection is closed. If your site already uses the old settings, nothing is recorded until you paste the new ones there.

If an AI bot has come through the connection in the meantime, it works, so it isn't replaced. To replace a connection that works, open **Manage**, create another, paste its settings on your site, then **Revoke** the old one.

## Send logs from any server

On another server or CDN, choose **Any server (webhook)**. Your log shipper, such as Vector, Fluent Bit or Logstash, sends one request a line, with the fields the setup steps list and show in an example line: the user agent, the IP address, the page, the status and the time, and the country if you have it. It sends them to the address shown, with the header that holds the secret. A batch sent twice is read once, and requests older than 7 days aren't counted.

## Upload a log file

Under **Or upload a log file** in the same dialog, click **Upload a log file** and pick an access log: the combined log format (Apache's and nginx's default), IIS logs (W3C extended format, with their Fields header line), Caddy access logs, or one request a line with the same fields as the webhook. A gzipped file works too. The dialog says how large a file can be and how many lines it may hold.

Ansvisor reads the file once and says how many lines it read, how many AI bot requests it found, and how many lines it left out: older than 7 days, for another site, or without a user agent. The common log format has no user agent, so it shows no bots. A file uploaded again isn't read twice. Only admins and managers can upload.

## Manage connections

**Manage** on the card lists your connections with their last request, lets you **Revoke** one, and shows this month's use. Cloud plans store a monthly number of detailed rows; past it, detailed rows pause until the next month and the totals are still counted. Log files, from Cloudflare Logpush, Vercel Drain, the webhook or an upload, also count against a monthly number of log records; past it, they aren't read until the next month. Only requests to your brand's own domains, or their subdomains, are kept.

## Dates and sample data

Bot counts are kept by UTC day, so the 24-hour range reads yesterday and today (UTC), and All time reads the last 90 days.

On the Starter plan, the section shows sample data with **Upgrade**. With no connection and no AI-bot data yet, it asks where your site runs, and **Preview with sample data** shows what the report looks like.
