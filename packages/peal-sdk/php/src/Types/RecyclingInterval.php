<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How long a recycling rule waits from one post to the next. Each post is due at the same wall-clock time as the source, in its time zone; a month shorter than the source's day takes its last day.
 */
class RecyclingInterval extends JsonSerializableType
{
    /**
     * @var int $count How many units the interval lasts: from 1 to 365 days, 52 weeks or 12 months.
     */
    #[JsonProperty('count')]
    public int $count;

    /**
     * @var value-of<RecyclingUnit> $unit What the interval counts in.
     */
    #[JsonProperty('unit')]
    public string $unit;

    /**
     * @param array{
     *   count: int,
     *   unit: value-of<RecyclingUnit>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->count = $values['count'];
        $this->unit = $values['unit'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
