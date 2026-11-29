<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A post's organic counts on one channel, as analytics last read them.
 */
class OrganicCounts extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel the post went out on.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?int $impressions How many times the post was shown, as last read; null where the platform tells none, which is not zero.
     */
    #[JsonProperty('impressions')]
    public ?int $impressions;

    /**
     * @var ?int $likes The post's likes, as last read; null where the platform tells none, which is not zero.
     */
    #[JsonProperty('likes')]
    public ?int $likes;

    /**
     * @var ?DateTime $readAt When analytics last read the counts, in UTC (ISO 8601). Null before the first read, or where the platform's counts are not read: the counts are then null too.
     */
    #[JsonProperty('readAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $readAt;

    /**
     * @var ?int $replies The post's replies, as last read; null where the platform tells none, which is not zero.
     */
    #[JsonProperty('replies')]
    public ?int $replies;

    /**
     * @var ?int $reposts The post's reposts, as last read; null where the platform tells none, which is not zero.
     */
    #[JsonProperty('reposts')]
    public ?int $reposts;

    /**
     * @param array{
     *   channelId: string,
     *   impressions?: ?int,
     *   likes?: ?int,
     *   readAt?: ?DateTime,
     *   replies?: ?int,
     *   reposts?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->impressions = $values['impressions'] ?? null;
        $this->likes = $values['likes'] ?? null;
        $this->readAt = $values['readAt'] ?? null;
        $this->replies = $values['replies'] ?? null;
        $this->reposts = $values['reposts'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
