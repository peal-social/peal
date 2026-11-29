<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The providers the workspace connected, in the catalogue's order.
 */
class AiProviderConnections extends JsonSerializableType
{
    /**
     * @var array<AiProviderConnection> $providers The connected providers, in the catalogue's order.
     */
    #[JsonProperty('providers'), ArrayType([AiProviderConnection::class])]
    public array $providers;

    /**
     * @param array{
     *   providers: array<AiProviderConnection>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->providers = $values['providers'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
