# Changelog

## 0.3.5

- Updated the Peal node, Peal Trigger node, Peal API credential, and README
  documentation links to the current `docs.peal.social/peal-api/*` paths. No
  functional changes to the nodes.

## 0.3.4

- Updated the development e2e command in the package README. No functional
  changes to the Peal or Peal Trigger nodes.

## 0.3.3

- Pointed the Peal node, Peal Trigger node, and Peal API credential
  documentation URLs to `https://docs.peal.social/developers/n8n`. No
  functional changes to the nodes.

## 0.3.2

- Updated package homepage (`https://peal.social/n8n/`), npm keywords, and
  README resource links. No functional changes to the Peal or Peal Trigger
  nodes.

## 0.3.1

- Removed a broken link from the package README. No functional changes to the
  Peal or Peal Trigger nodes.

## 0.3.0

This version follows Peal's current API, which renamed and reshaped several
routes. Saved workflows that use the Peal node need their nodes checked:
open each one, choose the operation again where it changed and fill in the
fields it now asks for.

- **Channel** is now **Social Account**, with Get and Get Many. Every field
  that named a channel names a social account, and Get Many reads every
  page when Return All is on.
- **Post**:
  - New: **Schedule** (at a time or in a queue's next free slot), **Send
    Now**, **Delete** and **Set Tags**.
  - **Reschedule** is replaced by Schedule.
  - **Get Outcome** and **Get Analytics** are gone: Get returns the post
    with its status, and analytics come from the new Analytics resource.
  - **Create** sends the text, media, alt texts, follow-ups and text per
    social account as one post. Choosing Queue now asks for the queue,
    which you can pick from a list. The Channel Sets, Default Signatures,
    Signature ID, Tag IDs, Shorten Links and Wait for Result fields are
    gone (tag a post with Set Tags).
  - **Get Many** filters by status only, with Pending Approval in place of
    Awaiting Approval.
- **Media**:
  - New: **Update Alt Text**.
  - Get Many filters by status (Pending, Uploaded, Ready, Rejected) in
    place of kind and search.
  - Upload sends the file in the parts Peal asks for, then completes it.
- **Analytics** is new: **Export** returns one item per post or per day
  between two dates.
- The credential is checked against `GET /api/v1/webhooks/event-types`,
  which any valid key may read, whatever its permissions.
- **Peal Trigger**:
  - Uses Peal's webhook routes (`/api/v1/webhooks`). Its **Events** list
    comes from Peal, so it offers every event the workspace can hear, and
    social accounts replace channels. Choose the events again in saved
    workflows: the channel events are now social account events.
  - Activating a workflow replaces the endpoint the node made before, so an
    endpoint Peal turned off, or one whose events or social accounts
    changed, is not left behind. Activating also deletes every other
    endpoint sending to the workflow's address, which needs
    `webhooks:read` besides `webhooks:manage`.
- The source moved to the
  [peal-social/peal](https://github.com/peal-social/peal/tree/main/packages/peal-n8n)
  repository, which publishes each release with an npm provenance
  statement.

## 0.2.1

- **Channel → Get Many** returns one item per channel, and the channel pickers
  list the workspace's channels. Peal lists channels as a plain array, which
  0.2.0 read as a page: it returned one empty item and empty pickers.
- A handle that already starts with `@` shows once in the pickers'
  descriptions.

## 0.2.0

- Published as `@peal-social/n8n-nodes-peal`, under Peal's npm organisation.
  `n8n-nodes-peal` 0.1.0 is deprecated: install the new name instead.

## 0.1.0

The first release.

- **Peal** node: create posts (publish now, at a time, in the next queue slot,
  or as a draft), get, list, reschedule, unschedule and cancel them, wait for
  their outcome and read their analytics; upload media from binary data or
  import it from a URL, then get, list and delete it; list channels. Usable as
  a tool by AI agents.
- **Peal Trigger** node: starts a workflow on any of Peal's webhook events, and
  checks each delivery's signature.
