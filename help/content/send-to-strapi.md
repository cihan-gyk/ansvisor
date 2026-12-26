---
title: Send pages to Strapi as draft entries
route: /dashboard/settings/integrations
keywords: [strapi, headless cms, draft entry, collection type, api token, send to cms]
synonyms: [publish to strapi, connect strapi, strapi draft and publish, strapi blog]
plan: all
updated: 2026-12-26
last_checked: 2026-12-26
owner: Cihan
app_version: 0.5.0
approved: false
sources: [docs/guides/send-to-cms.mdx]
---
If your site reads its content from Strapi, Send to CMS can put each Content Editor page in it as a draft entry. You publish it in Strapi. Ansvisor never publishes on its own. It works with Strapi 5 and Strapi 4.

## Connect your Strapi

In Strapi, open **Settings › API Tokens** and create a token. Pick **Full access**, or **Custom** with find, create and update on the collection type your pages go to.

In **Settings › Integrations** in Ansvisor, open the **Strapi** card with the brand selected. Enter the address your Strapi admin panel is on and the token, and click **Connect**. The address must be public and use https, without a port. Ansvisor checks it before it keeps anything. The token is kept encrypted and never shown again. Only admins and managers can connect.

## Pick where pages go

Pick the **collection type**, then the field for each part of the page. Title and body are required; slug, excerpt, meta title, meta description and structured data are optional. The body can be rich text (Markdown), rich text (Blocks) or long text. Fields inside a component, and fields from an editor plugin, can't be picked.

A Custom token can't list collection types. Then type the **API name** in the plural, such as articles, and click **Check**. If the collection type is empty, add a draft to it in Strapi first.

Enter the **live address** with {slug} in it, where a published page shows on your site, and click **Save**.

## Why a collection type is refused

With **Draft & Publish** off, Strapi puts every new entry live at once, so Ansvisor doesn't send there. Turn it on in Strapi: open the **Content-Type Builder**, pick the type, click **Edit** and open **Advanced settings**. Then pick the type again. Ansvisor checks this before every send, so turning it off later stops the send too.

## Send and publish

In the Send dialog, pick **Strapi**. The page goes as a draft entry. Sending again updates the same entry.

If the entry is already published, it depends on your version. In Strapi 5 the change waits as a draft until you publish it. Strapi 4 keeps no draft of a published entry, so the page goes as a new draft and you move the text over.

A Blocks body takes no images: add them from Strapi's media library. Its tables go as lists. Once you publish the entry, the page shows as **Published** in the Library.

## Change the token or disconnect

**Change token** takes a new token. If Strapi refuses the saved one, the card says **Token refused**. **Disconnect** removes the token from Ansvisor; delete it in Strapi too.
