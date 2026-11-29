<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A post's counts as read at one moment.
 */
class MetricsSnapshot extends JsonSerializableType
{
    /**
     * @var DateTime $collectedAt When the counts were read, in UTC (ISO 8601).
     */
    #[JsonProperty('collectedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $collectedAt;

    /**
     * @var PostMetrics $metrics The counts as read then.
     */
    #[JsonProperty('metrics')]
    public PostMetrics $metrics;

    /**
     * @param array{
     *   collectedAt: DateTime,
     *   metrics: PostMetrics,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->collectedAt = $values['collectedAt'];
        $this->metrics = $values['metrics'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
