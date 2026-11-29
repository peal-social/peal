<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a partner account holds now, and what it held each of the last 35 days.
 */
class PartnerUsage extends JsonSerializableType
{
    /**
     * @var int $channels How many channels are connected across the partner's workspaces and its home workspace, which one plan holds together.
     */
    #[JsonProperty('channels')]
    public int $channels;

    /**
     * @var array<PartnerUsageDay> $days What the partner held at the end of each of the last 35 days.
     */
    #[JsonProperty('days'), ArrayType([PartnerUsageDay::class])]
    public array $days;

    /**
     * @var int $workspaces How many workspaces the partner owns.
     */
    #[JsonProperty('workspaces')]
    public int $workspaces;

    /**
     * @param array{
     *   channels: int,
     *   days: array<PartnerUsageDay>,
     *   workspaces: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'];
        $this->days = $values['days'];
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
