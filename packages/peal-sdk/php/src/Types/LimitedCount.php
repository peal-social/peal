<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How many of something a post holds, and the most its platform takes.
 */
class LimitedCount extends JsonSerializableType
{
    /**
     * @var int $count How many the post holds.
     */
    #[JsonProperty('count')]
    public int $count;

    /**
     * @var ?int $maximum The most the platform takes. Null when Peal knows no limit for the platform.
     */
    #[JsonProperty('maximum')]
    public ?int $maximum;

    /**
     * @param array{
     *   count: int,
     *   maximum?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->count = $values['count'];
        $this->maximum = $values['maximum'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
