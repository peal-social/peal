<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How many channels match the `platform` and `q` asked for, by status, whatever `status` asked for.
 */
class ChannelPageCounts extends JsonSerializableType
{
    /**
     * @var int $active How many matching channels are `active`.
     */
    #[JsonProperty('active')]
    public int $active;

    /**
     * @var int $disabled How many matching channels are `disabled`.
     */
    #[JsonProperty('disabled')]
    public int $disabled;

    /**
     * @var int $refreshNeeded How many matching channels are `refreshNeeded`.
     */
    #[JsonProperty('refreshNeeded')]
    public int $refreshNeeded;

    /**
     * @param array{
     *   active: int,
     *   disabled: int,
     *   refreshNeeded: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->active = $values['active'];
        $this->disabled = $values['disabled'];
        $this->refreshNeeded = $values['refreshNeeded'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
