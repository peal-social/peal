<?php

namespace Peal\Automations\Feeds\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\FeedMode;

class NewFeed extends JsonSerializableType
{
    /**
     * @var ?bool $attachPicture Whether each item's picture is imported into the media library and attached to its post. False when left out. Whoever adds the feed needs media:upload.
     */
    #[JsonProperty('attachPicture')]
    public ?bool $attachPicture;

    /**
     * @var ?array<string> $channelIds The ids of the channels its posts are for, as `channels.list` answers them. None when left out.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public ?array $channelIds;

    /**
     * @var ?string $channelSetId The id of a channel set whose channels its posts are for too.
     */
    #[JsonProperty('channelSetId')]
    public ?string $channelSetId;

    /**
     * @var ?value-of<FeedMode> $mode Whether its items become drafts or posts on a queue. `draft` when left out.
     */
    #[JsonProperty('mode')]
    public ?string $mode;

    /**
     * @var ?string $queueId The id of the queue its posts go on, for `queue`. The workspace's default queue when left out.
     */
    #[JsonProperty('queueId')]
    public ?string $queueId;

    /**
     * @var ?string $template What the feed's posts say: 1000 characters at most and not blank, where `{title}`, `{link}` and `{summary}` are replaced by the item's (a summary gives 280 characters at most). Filled to the longest an item may give, it must still fit a post. By default the title, a blank line and the link.
     */
    #[JsonProperty('template')]
    public ?string $template;

    /**
     * @var string $url The feed's address: a public HTTPS address, 2048 characters at most.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @param array{
     *   url: string,
     *   attachPicture?: ?bool,
     *   channelIds?: ?array<string>,
     *   channelSetId?: ?string,
     *   mode?: ?value-of<FeedMode>,
     *   queueId?: ?string,
     *   template?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->attachPicture = $values['attachPicture'] ?? null;
        $this->channelIds = $values['channelIds'] ?? null;
        $this->channelSetId = $values['channelSetId'] ?? null;
        $this->mode = $values['mode'] ?? null;
        $this->queueId = $values['queueId'] ?? null;
        $this->template = $values['template'] ?? null;
        $this->url = $values['url'];
    }
}
