<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A workspace's channels, those to reconnect, and those turned off, counted.
 */
class OverviewChannels extends JsonSerializableType
{
    /**
     * @var int $connected How many channels the workspace has connected.
     */
    #[JsonProperty('connected')]
    public int $connected;

    /**
     * @var int $off How many of them are turned off.
     */
    #[JsonProperty('off')]
    public int $off;

    /**
     * @var int $toReconnect How many of them must be reconnected.
     */
    #[JsonProperty('toReconnect')]
    public int $toReconnect;

    /**
     * @param array{
     *   connected: int,
     *   off: int,
     *   toReconnect: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->connected = $values['connected'];
        $this->off = $values['off'];
        $this->toReconnect = $values['toReconnect'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
