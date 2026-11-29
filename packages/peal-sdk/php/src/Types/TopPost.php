<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One of a range's posts that people did the most with, on one channel.
 */
class TopPost extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var int $engagement Likes, reposts, replies and quotes together.
     */
    #[JsonProperty('engagement')]
    public int $engagement;

    /**
     * @var PostMetrics $metrics The post's latest counts on the channel.
     */
    #[JsonProperty('metrics')]
    public PostMetrics $metrics;

    /**
     * @var ?string $permalink The post's address on the platform; null when the platform gave none.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var string $postId The post's id.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var DateTime $publishedAt When the post went live on the channel, in UTC (ISO 8601).
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $publishedAt;

    /**
     * @var string $targetId The id of the post's target on the channel, as the post lists it in `targets`.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @param array{
     *   channelId: string,
     *   engagement: int,
     *   metrics: PostMetrics,
     *   postId: string,
     *   publishedAt: DateTime,
     *   targetId: string,
     *   permalink?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->engagement = $values['engagement'];
        $this->metrics = $values['metrics'];
        $this->permalink = $values['permalink'] ?? null;
        $this->postId = $values['postId'];
        $this->publishedAt = $values['publishedAt'];
        $this->targetId = $values['targetId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
