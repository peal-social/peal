<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A post a recycling rule will make, and the variant it will say.
 */
class RecyclingComing extends JsonSerializableType
{
    /**
     * @var DateTime $at When the post is due, in UTC (ISO 8601). On a queue, it takes the queue's first free slot from then.
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public DateTime $at;

    /**
     * @var int $occurrence Its place among the rule's posts, from 1 for the source.
     */
    #[JsonProperty('occurrence')]
    public int $occurrence;

    /**
     * @var ?int $variant The place of the variant it will say, from 1; null for the source's own text.
     */
    #[JsonProperty('variant')]
    public ?int $variant;

    /**
     * @param array{
     *   at: DateTime,
     *   occurrence: int,
     *   variant?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->at = $values['at'];
        $this->occurrence = $values['occurrence'];
        $this->variant = $values['variant'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
