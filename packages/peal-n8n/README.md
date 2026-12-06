# @peal-social/n8n-nodes-peal

This package adds [Peal](https://peal.social) to [n8n](https://n8n.io). Your
workflows can draft, schedule and queue social media posts on every social
account your Peal workspace connects, upload the images and videos that go
with them, export analytics, and start when something happens in Peal, such
as a post going live or failing.

It has two nodes:

- **Peal**, for posts, media, social accounts and analytics. AI agents in
  n8n can use it as a tool.
- **Peal Trigger**, which starts a workflow on a Peal webhook event.

[Installation](#installation) · [Credentials](#credentials) ·
[Operations](#operations) · [Example](#example) · [Trigger](#trigger) ·
[Time zones](#time-zones) · [Compatibility](#compatibility) ·
[Development](#development)

## Installation

In n8n, open **Settings**, then **Community nodes**, choose **Install**, and
enter `@peal-social/n8n-nodes-peal`. n8n's guide to
[installing community nodes](https://docs.n8n.io/integrations/community-nodes/installation/)
covers self-hosted instances and the command line.

## Credentials

The nodes sign in with an API key of your Peal workspace:

1. In Peal, open the workspace's **Settings**, then **API keys**, and create a
   key. It starts with `peal_`, and Peal shows it once.
2. In n8n, create a **Peal API** credential and paste the key.
3. Leave **Server** as `https://app.peal.social`, unless you run Peal yourself:
   then enter your server's address.

A key holds some of the permissions of the member who created it. Give it the
ones your workflows use:

| To                                                | The key needs                                          |
| ------------------------------------------------- | ------------------------------------------------------ |
| Pick or list social accounts                      | `social-accounts:read`                                 |
| Save drafts                                       | `post:create`, `social-accounts:read`                  |
| Publish, schedule or queue a new post             | `post:create`, `post:schedule`, `social-accounts:read` |
| Schedule, send, unschedule or cancel a saved post | `post:schedule`                                        |
| Get and list posts, and pick a queue              | `post:read`                                            |
| Tag a post                                        | `post:update`                                          |
| Delete a post                                     | `post:delete`                                          |
| Export analytics                                  | `analytics:read`                                       |
| Upload or import media, and change its alt text   | `media:upload`, `media:read`                           |
| Delete media                                      | `media:delete`                                         |
| Use the trigger                                   | `webhooks:manage`, `webhooks:read`                     |

n8n checks the credential with a request any valid key may make, whatever
its permissions (`GET /api/v1/webhooks/event-types`).

## Operations

### Post

| Operation  | What it does                                                                                        |
| ---------- | --------------------------------------------------------------------------------------------------- |
| Create     | Publishes a post now, schedules it at a time, puts it in a queue's next free slot, or saves a draft |
| Get        | Gets a post, with its status and the state of each social account it goes to                        |
| Get Many   | Lists the workspace's posts, filtered by status                                                     |
| Schedule   | Gives a draft or a scheduled post a time, or the next free slot of a queue                          |
| Send Now   | Publishes a draft or a scheduled post at once                                                       |
| Unschedule | Takes a scheduled post back to draft                                                                |
| Cancel     | Cancels a scheduled post                                                                            |
| Set Tags   | Replaces a post's tags                                                                              |
| Delete     | Deletes a post from Peal. What is already live stays on the platforms.                              |

**Create** takes the social accounts, the text and when the post goes out.
Its additional fields add media with their alt texts, another text for some
social accounts, follow-ups such as the next posts of a thread, and an
idempotency key, so that sending the same request twice creates one post.

Peal checks every post against each platform's limits before it accepts it.
When it refuses one, the node's error carries Peal's explanation.

### Media

| Operation       | What it does                                                                 |
| --------------- | ---------------------------------------------------------------------------- |
| Upload          | Uploads an image, video or document from the item's binary data              |
| Import From URL | Has Peal fetch a public image or video and add it to the workspace's library |
| Get             | Gets a file of the library                                                   |
| Get Many        | Lists the library, filtered by status                                        |
| Update Alt Text | Changes the text that describes a file to people who can't see it            |
| Delete          | Deletes a file                                                               |

An uploaded file's `id` goes into a post's **Media** field. Large files go up
in the parts Peal asks for, one after the other.

### Social Account

| Operation | What it does                                                            |
| --------- | ----------------------------------------------------------------------- |
| Get       | Gets a social account connected to the workspace                        |
| Get Many  | Lists the social accounts connected to the workspace, with their status |

You connect social accounts in Peal. The nodes pick from those already
connected.

### Analytics

| Operation | What it does                                                                         |
| --------- | ------------------------------------------------------------------------------------ |
| Export    | Returns one item per post, or per day, between two dates, with the counts Peal keeps |

Peal counts its days in UTC: a **From** or **To** date that carries an offset
is taken on its day in UTC, and a date without one on the day it names.

## Example

A workflow that drafts a post on every connected social account each time a
form is sent:

1. An **n8n Form Trigger** with a **Text** field.
2. **Peal**, resource **Social Account**, operation **Get Many**, Return All
   on. It returns one item per social account.
3. **Peal**, resource **Post**, operation **Create**: **Social Account Names
   or IDs** set to the expression `{{ [$json.id] }}`, **Text** to
   `{{ $('n8n Form Trigger').item.json.Text }}`, **Publish** to **Save as
   Draft**.

Each draft shows in Peal's Posts page, where someone can read it and schedule
it. Set **Publish** to **In the Next Queue Slot** and pick a queue to have
Peal give it the next free time instead.

## Trigger

**Peal Trigger** starts a workflow on the events you choose: a post published,
failed or finished, a social account that must be reconnected, a file ready, a
comment or a message received, and the rest of
[Peal's webhook events](https://docs.peal.social/developers/webhooks). Choose
social accounts to hear only their events.

When you activate the workflow, the trigger creates a webhook endpoint in the
workspace, and deletes it when you deactivate it. Activating also deletes any
other endpoint sending to the workflow's address, such as one left by an
activation that failed half way, so none keeps a place among the workspace's
endpoints. It checks each delivery's
signature with the endpoint's secret and refuses those it can't verify, so only
Peal starts the workflow.

Two limits come from Peal:

- Peal sends events only to public HTTPS addresses on port 443, so your n8n
  must be reachable from the internet. n8n Cloud is. A self-hosted n8n needs
  `WEBHOOK_URL` set to its public HTTPS address; Peal refuses `http://`,
  private addresses and other ports when the trigger creates its endpoint.
- A workspace has 10 webhook endpoints at most. Each active workflow with a
  Peal Trigger takes one, and n8n's test listening takes one while it runs.

An event carries ids, states and links, never a post's text. Use the Peal node's
**Get** operation to read the post an event names.

Peal sends an event again when it gets no answer, so a delivery n8n took
whose answer was lost on the way back reaches the workflow twice. Each item
has the event's `id`, the same on every delivery of that event (and the
`webhook-id` header Peal signs): when running twice for one event matters,
skip an `id` the workflow has handled already.

When deliveries keep failing, Peal turns the endpoint off and sends it
nothing more. Deactivate the workflow and activate it again: the trigger
then deletes that endpoint and makes a new one.

## Time zones

Peal schedules a post at an instant and keeps the time zone it was chosen in,
so a post scheduled for 09:00 in Paris stays at 09:00 when the clocks change.

A date from n8n's date picker has no offset: Peal reads it as a time on the
clock in the **Time Zone** field, or in the workflow's time zone when that
field is empty. A date from an expression that carries an offset, such as
`2026-12-01T09:30:00+01:00` or `{{ $now.plus({ days: 1 }) }}`, is that
instant.

## Compatibility

Built and tested with n8n 2.50.6. The nodes use n8n's node API version 1 and
need no runtime dependencies, as n8n Cloud requires.

## Development

The package lives in [Peal's repository](https://github.com/peal-social/peal),
in `packages/peal-n8n`, and is built with n8n's
[`@n8n/node-cli`](https://www.npmjs.com/package/@n8n/node-cli). From the
repository's root, after `bun install`:

```sh
bun nx run peal-n8n:check      # n8n's lint
bun nx run peal-n8n:typecheck
bun nx run peal-n8n:test
bun nx run peal-n8n:build
bun nx run peal-n8n-e2e:e2e    # the nodes in a real n8n, in Docker
```

## Resources

- [Peal for n8n overview](https://peal.social/n8n/) · [All supported platforms](https://peal.social/platforms/)
- [2026 Platform Specs & API Limits](https://peal.social/platform-specs/) · [Pricing](https://peal.social/pricing/) (first 2 connected accounts free, no credit card)
- [Peal's API reference](https://docs.peal.social/reference)
- [Peal's webhooks](https://docs.peal.social/developers/webhooks)
- [n8n's community nodes](https://docs.n8n.io/integrations/community-nodes/)

## License

[MIT](LICENSE.md)
