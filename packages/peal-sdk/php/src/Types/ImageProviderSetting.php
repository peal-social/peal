<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The workspace's image provider, or null when it brought none.
 */
class ImageProviderSetting extends JsonSerializableType
{
    /**
     * @var ?ImageProvider $provider The workspace's image provider, or null when it brought none.
     */
    #[JsonProperty('provider')]
    public ?ImageProvider $provider;

    /**
     * @param array{
     *   provider?: ?ImageProvider,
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
