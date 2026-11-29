<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The workspace's text provider, or null when it brought none.
 */
class TextProviderSetting extends JsonSerializableType
{
    /**
     * @var ?TextProvider $provider The workspace's text provider, or null when it brought none.
     */
    #[JsonProperty('provider')]
    public ?TextProvider $provider;

    /**
     * @param array{
     *   provider?: ?TextProvider,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->provider = $values['provider'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
