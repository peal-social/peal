<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A post on one of its channels, and its counts over time.
 */
class TargetMetrics extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var bool $collecting Whether its counts are still read: every hour for 48 hours after it went live, then every day until it is 30 days old.
     */
    #[JsonProperty('collecting')]
    public bool $collecting;

    /**
     * @var ?DateTime $lastCollectedAt When its counts were read last, in UTC (ISO 8601); null when they were not read yet.
     */
    #[JsonProperty('lastCollectedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastCollectedAt;

    /**
     * @var ?PostMetrics $latest Its counts as read last; null when they were not read yet.
     */
    #[JsonProperty('latest')]
    public ?PostMetrics $latest;

    /**
     * @var ?string $permalink The post's address on the platform; null when the platform gave none.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var DateTime $publishedAt When the post went live on the channel, in UTC (ISO 8601).
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $publishedAt;

    /**
     * @var array<MetricsSnapshot> $snapshots Every reading of its counts, oldest first.
     */
    #[JsonProperty('snapshots'), ArrayType([MetricsSnapshot::class])]
    public array $snapshots;

    /**
     * @var string $targetId The id of the post's target on the channel, as the post lists it in `targets`.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @param array{
     *   channelId: string,
     *   collecting: bool,
     *   publishedAt: DateTime,
     *   snapshots: array<MetricsSnapshot>,
     *   targetId: string,
     *   lastCollectedAt?: ?DateTime,
     *   latest?: ?PostMetrics,
     *   permalink?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->collecting = $values['collecting'];
        $this->lastCollectedAt = $values['lastCollectedAt'] ?? null;
        $this->latest = $values['latest'] ?? null;
        $this->permalink = $values['permalink'] ?? null;
        $this->publishedAt = $values['publishedAt'];
        $this->snapshots = $values['snapshots'];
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
