<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A queue's coming slots, and the slot a post added now would take. It is advice: the slot is decided when a post is added.
 */
class QueuePreview extends JsonSerializableType
{
    /**
     * @var ?DateTime $nextFree The slot a post added now would take, in UTC (ISO 8601), which may come after `slots`. Null when there is none, and `noRoom` says why.
     */
    #[JsonProperty('nextFree'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $nextFree;

    /**
     * @var ?value-of<QueueNoRoom> $noRoom Why no slot is free: the queue has no slot (`noSlots`), or every slot of the coming year is taken (`full`). Null when one is.
     */
    #[JsonProperty('noRoom')]
    public ?string $noRoom;

    /**
     * @var array<PreviewSlot> $slots The queue's next slots after now, in order.
     */
    #[JsonProperty('slots'), ArrayType([PreviewSlot::class])]
    public array $slots;

    /**
     * @param array{
     *   slots: array<PreviewSlot>,
     *   nextFree?: ?DateTime,
     *   noRoom?: ?value-of<QueueNoRoom>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->nextFree = $values['nextFree'] ?? null;
        $this->noRoom = $values['noRoom'] ?? null;
        $this->slots = $values['slots'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
