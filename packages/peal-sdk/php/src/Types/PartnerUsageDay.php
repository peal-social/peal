<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * What a partner held at the end of a day (UTC).
 */
class PartnerUsageDay extends JsonSerializableType
{
    /**
     * @var int $channels How many channels were connected across the partner's workspaces and its home workspace.
     */
    #[JsonProperty('channels')]
    public int $channels;

    /**
     * @var DateTime $day The day, in UTC, as `2026-11-10`.
     */
    #[JsonProperty('day'), Date(Date::TYPE_DATE)]
    public DateTime $day;

    /**
     * @var int $workspaces How many workspaces the partner owned.
     */
    #[JsonProperty('workspaces')]
    public int $workspaces;

    /**
     * @param array{
     *   channels: int,
     *   day: DateTime,
     *   workspaces: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'];
        $this->day = $values['day'];
        $this->workspaces = $values['workspaces'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
