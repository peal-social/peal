<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Followers over a range: how many at its end, and how many more than at its start. `gained` counts from the first day Peal read the account when that is within the range, as Peal keeps followers from the day a channel is connected.
 */
class FollowerChange extends JsonSerializableType
{
    /**
     * @var ?int $current How many followers there were at the range's end; null where Peal has read none.
     */
    #[JsonProperty('current')]
    public ?int $current;

    /**
     * @var ?int $gained How many more followers than at the range's start, fewer when negative; null where Peal has read none.
     */
    #[JsonProperty('gained')]
    public ?int $gained;

    /**
     * @param array{
     *   current?: ?int,
     *   gained?: ?int,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->current = $values['current'] ?? null;
        $this->gained = $values['gained'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
