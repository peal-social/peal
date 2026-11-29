<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a reshuffle of a queue did.
 */
class QueueReshuffle extends JsonSerializableType
{
    /**
     * @var int $moved How many posts it moved onto their slots.
     */
    #[JsonProperty('moved')]
    public int $moved;

    /**
     * @var int $remaining How many posts it had not placed when it stopped.
     */
    #[JsonProperty('remaining')]
    public int $remaining;

    /**
     * @var ?value-of<ReshuffleStop> $stoppedBy Why it stopped before placing every post. Null when it went through.
     */
    #[JsonProperty('stoppedBy')]
    public ?string $stoppedBy;

    /**
     * @var int $unchanged How many posts it left where they were: already on their slots, not the caller's to move, or changed by someone else while it ran.
     */
    #[JsonProperty('unchanged')]
    public int $unchanged;

    /**
     * @param array{
     *   moved: int,
     *   remaining: int,
     *   unchanged: int,
     *   stoppedBy?: ?value-of<ReshuffleStop>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->moved = $values['moved'];
        $this->remaining = $values['remaining'];
        $this->stoppedBy = $values['stoppedBy'] ?? null;
        $this->unchanged = $values['unchanged'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
