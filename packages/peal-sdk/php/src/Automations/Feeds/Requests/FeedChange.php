<?php

namespace Peal\Automations\Feeds\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\FeedMode;
use Peal\Automations\Feeds\Types\FeedChangeStatus;

class FeedChange extends JsonSerializableType
{
    /**
     * @var ?bool $attachPicture Whether each item's picture is imported into the media library and attached to its post.
     */
    #[JsonProperty('attachPicture')]
    public ?bool $attachPicture;

    /**
     * @var ?array<string> $channelIds The ids of the channels its posts are for, in place of those it had.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public ?array $channelIds;

    /**
     * @var ?string $channelSetId The id of a channel set whose channels its posts are for too, or null for none.
     */
    #[JsonProperty('channelSetId')]
    public ?string $channelSetId;

    /**
     * @var ?value-of<FeedMode> $mode Whether its items become drafts or posts on a queue.
     */
    #[JsonProperty('mode')]
    public ?string $mode;

    /**
     * @var ?string $queueId The id of the queue its posts go on, or null for the workspace's default queue.
     */
    #[JsonProperty('queueId')]
    public ?string $queueId;

    /**
     * @var ?value-of<FeedChangeStatus> $status `paused` pauses the feed. `active` sets a paused or stopped feed going again: Peal reads it at once, and the items it holds then never become posts.
     */
    #[JsonProperty('status')]
    public ?string $status;

    /**
     * @var ?string $template What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
     */
    #[JsonProperty('template')]
    public ?string $template;

    /**
     * @var ?string $url The feed's address: a public HTTPS address, 2048 characters at most. Peal reads a new address at once, and the items it holds then never become posts.
     */
    #[JsonProperty('url')]
    public ?string $url;

    /**
     * @param array{
     *   attachPicture?: ?bool,
     *   channelIds?: ?array<string>,
     *   channelSetId?: ?string,
     *   mode?: ?value-of<FeedMode>,
     *   queueId?: ?string,
     *   status?: ?value-of<FeedChangeStatus>,
     *   template?: ?string,
     *   url?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->attachPicture = $values['attachPicture'] ?? null;
        $this->channelIds = $values['channelIds'] ?? null;
        $this->channelSetId = $values['channelSetId'] ?? null;
        $this->mode = $values['mode'] ?? null;
        $this->queueId = $values['queueId'] ?? null;
        $this->status = $values['status'] ?? null;
        $this->template = $values['template'] ?? null;
        $this->url = $values['url'] ?? null;
    }
}
