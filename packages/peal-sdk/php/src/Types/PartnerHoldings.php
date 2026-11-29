<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a partner holds now.
 */
class PartnerHoldings extends JsonSerializableType
{
    /**
     * @var int $channels The channels connected across its home workspace and every workspace it owns, which its plan's channel limit counts.
     */
    #[JsonProperty('channels')]
    public int $channels;

    /**
     * @var int $workspaces The workspaces it owns, its home workspace left out.
     */
    #[JsonProperty('workspaces')]
    public int $workspaces;

    /**
     * @param array{
     *   channels: int,
     *   workspaces: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'];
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
