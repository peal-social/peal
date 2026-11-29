<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ChannelStatusDisabled extends JsonSerializableType
{
    /**
     * @var bool $refreshNeeded Whether the channel's token stopped working while it was off. When true, turning the channel back on asks to reconnect it.
     */
    #[JsonProperty('refreshNeeded')]
    public bool $refreshNeeded;

    /**
     * @param array{
     *   refreshNeeded: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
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
