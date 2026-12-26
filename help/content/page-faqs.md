---
title: Add FAQs to your pages
route: /dashboard/content/faqs
keywords: [faq, faqs, no faq, rows per page, pick pages, page order, large site, faq page, frequently asked questions, bulk faq, product faq, category faq, faq draft, faq results, regenerate faq]
synonyms: [questions and answers, add questions to pages, faq generator, faq limit]
plan: all
updated: 2026-12-26
last_checked: 2026-12-26
owner: Cihan
app_version: 0.5.0
approved: false
sources: [web/messages/en.json]
---
**FAQs**, a tab of **Content** in the sidebar, answers your buyers' questions on the product, category and service pages you already have. Pick pages, approve the questions, check the answers, then send them to your site as drafts. Your live pages change only when you publish on your own site. Admins and managers can do all of this; analysts can look.

## Pick pages

**Pages** lists your own product, category and service pages, from your sitemap, your product catalog and the pages AI answers cite. The top line says how many there are and how many have no FAQ. Pages known to have no FAQ come first; **No FAQ** shows only those. You can also filter by type, or search.

Tick up to 50 pages and click **Suggest questions** in the bar at the bottom, which stays in view as you scroll. Ansvisor prepares 10 questions and 5 spares for each page in the background, so you can leave. Suggestions don't use your content allowance.

Up to 50 pages of a workspace can wait for approval at a time. Approve or discard some to make room.

## Which pages come first

Pages you added yourself stay on top, then pages known to have no FAQ. These are ordered by what Ansvisor has measured, and the row says what put the page there:

- **Cited by AI**: AI answers cited it in the last 30 days.
- **Visits**: visits from Google Analytics in the last 30 days.
- **Google views**: how often Google showed it in the last 28 days Search Console reported.

Cited pages come before visited ones, and those before pages seen on Google. The pages not checked yet follow in the same order. A page with nothing measured says nothing.

**Pick 10 for me** ticks the first 10 pages not known to have a FAQ, or fewer when there are fewer. With a filter or a search on, it picks from those pages only. Change the ticks as you like: nothing starts until you click **Suggest questions**.

## How pages are checked for a FAQ

When a page comes on screen in the list, Ansvisor opens it and counts the questions it already answers. This uses no AI. A page not opened yet shows a dash and counts as not checked, so the number without a FAQ grows as you scroll. A count is read again after 30 days. Pages are checked only for admins and managers.

## Large sites and missing pages

Choose how many rows to see under the list, from 50 to 1,000; this browser remembers it.

Ansvisor keeps up to 5,000 addresses from your sitemap. When your sitemap has more, a note above the list says so, and each of its files gets a share, so category pages aren't lost behind products. Products from your catalog are all listed.

For pages that aren't listed, click **Add address** and paste one address or up to 200: one per line, or separated by commas. They must be on your brand's site, and they go to the top of the list. For a list, Ansvisor says how many were added, were in the list already, or couldn't be added and why.

## Where the questions come from

Each question shows its source:

- **Google**: a search already measured for your prompts, with its monthly searches.
- **Google Search Console**: a search Google showed your site for, from the last 28 days it reported. It is about your whole site, not this one page. It needs Search Console connected.
- **ChatGPT searched**: a search ChatGPT made while answering your prompts.
- **ChatGPT's next question**: a follow-up ChatGPT offered.
- **From your page**: written from the page's own text, with no search data behind it.
- **Yours**: a question you wrote or changed.

When the page doesn't answer a question, a note says you will be asked for the information.

## Approve the questions

Pick a page on the left; the bar at the top always names the page you are on. Change a question with the pencil, or remove it with the cross: the next spare takes its place. **Add** beside a spare adds it yourself when there is room. A page publishes 10 questions at most. **Discard** puts the page's questions aside; suggesting questions for it again within 30 days brings them back.

Click **Approve** for this page, or **Approve all** for every page waiting. Answers are written only after you approve. The line beside **Approve all** says how much of your monthly content allowance it uses, what is left, and when it resets if that isn't enough.

## Check the answers

Answers use only your page's text, your product catalog and your brand facts, and each names its source. Change any answer with the pencil.

When none of them holds the answer, the question asks you for it. Write the fact and Ansvisor writes the answer from it. Leave it empty and that question isn't sent.

**Download** saves one page's FAQ and **Download all** saves every page's. The file holds the visible questions and answers, and the matching structured data.

## Send to your site as a draft

**Send** sends one page's FAQ and **Send all** sends every page's. Nothing goes live until you publish.

- **Shopify** product pages: the answers wait as drafts in the product FAQ, and you approve each one in Settings › Integrations.
- **Webflow** and **Framer**: the text waits in the page's item and goes live the next time anyone publishes that site.
- **Contentful**: the entry waits as a draft, without the structured data.

For other sites, download the file and add it to the page yourself. When a page can't take a draft safely, for example because its text holds embeds, nothing is written and the page says why.

## When a FAQ is live

After you publish, Ansvisor looks at your live page once a day and marks the FAQ **Live** when it finds the questions there. To look right away, click **Check** on the **Sent** step.

## See the results

On **Pages**, click **Results** beside a live page. It compares the 30 days after the FAQ went live with the 30 days before: AI citations, prompts citing the page, AI visits and Google clicks. Until 30 days have passed, it says when the results come. A figure that wasn't measured says so.

The figures are for the whole page. The FAQ may not be the only reason for a change.

## Regenerate a FAQ

If the result isn't what you expected, open **Results**, click **Keep** on the questions you like and then **Regenerate**. You get new questions, and the kept ones stay. The FAQ on your page stays until you publish the new one. A regenerated page counts again once its answers are written.

## What it uses of your plan

FAQs share the monthly content allowance with new opportunities: every 3 pages whose answers are written use one. Pages add up over the month, so pages 1 to 3 use one and pages 4 to 6 use a second. Suggested questions, your edits, downloads and sends use none, and neither does a page no answer could be written for. The usage card on **Opportunities** shows how much went to FAQs and when it resets.

Suggesting and writing also use your workspace's AI usage. If it runs out partway, what is done stays, and the other pages wait for you.
