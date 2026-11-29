<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Whether this server shortens links, and what the workspace chose for its new posts.
 */
class ShortLinkStatus extends JsonSerializableType
{
    /**
     * @var bool $available Whether the server has short links: off unless its operator set where they live.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var ?string $base What every short address starts with; null when short links are not available.
     */
    #[JsonProperty('base')]
    public ?string $base;

    /**
     * @var bool $byDefault Whether new posts ask for short links unless they say not, whatever makes them: a post that leaves `shortenLinks` out takes it when it is made. On a server without short links, nothing is shortened whatever it says.
     */
    #[JsonProperty('byDefault')]
    public bool $byDefault;

    /**
     * @var ?int $shortLength How long a short address is, in UTF-16 code units: only a link longer than this is replaced. Null when short links are not available.
     */
    #[JsonProperty('shortLength')]
    public ?int $shortLength;

    /**
     * @param array{
     *   available: bool,
     *   byDefault: bool,
     *   base?: ?string,
     *   shortLength?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->base = $values['base'] ?? null;
        $this->byDefault = $values['byDefault'];
        $this->shortLength = $values['shortLength'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
