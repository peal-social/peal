<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The latest counts of a range's posts on one channel, added up.
 */
class ChannelMetrics extends JsonSerializableType
{
    /**
     * @var ?int $impressions The posts' impressions, added up; null when no post had any.
     */
    #[JsonProperty('impressions')]
    public ?int $impressions;

    /**
     * @var int $likes The posts' likes, added up.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var int $posts How many posts went live, counting each channel a post went out on.
     */
    #[JsonProperty('posts')]
    public int $posts;

    /**
     * @var ?int $quotes The posts' quotes, added up; null when no post had any.
     */
    #[JsonProperty('quotes')]
    public ?int $quotes;

    /**
     * @var int $replies The posts' replies, added up.
     */
    #[JsonProperty('replies')]
    public int $replies;

    /**
     * @var int $reposts The posts' reposts, added up.
     */
    #[JsonProperty('reposts')]
    public int $reposts;

    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @param array{
     *   likes: int,
     *   posts: int,
     *   replies: int,
     *   reposts: int,
     *   channelId: string,
     *   impressions?: ?int,
     *   quotes?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->impressions = $values['impressions'] ?? null;
        $this->likes = $values['likes'];
        $this->posts = $values['posts'];
        $this->quotes = $values['quotes'] ?? null;
        $this->replies = $values['replies'];
        $this->reposts = $values['reposts'];
        $this->channelId = $values['channelId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
