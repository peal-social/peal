<?php

namespace Peal\Assistant\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\AiProvider;

class AiCapabilityModelChange extends JsonSerializableType
{
    /**
     * @var ?string $model The model the provider is asked for, on one line, 200 characters at most. Every use needs one (AiModelRequired otherwise) but `composition`, which takes none: its model is always `edit`.
     */
    #[JsonProperty('model')]
    public ?string $model;

    /**
     * @var value-of<AiProvider> $provider A provider the workspace connected that offers this use.
     */
    #[JsonProperty('provider')]
    public string $provider;

    /**
     * @param array{
     *   provider: value-of<AiProvider>,
     *   model?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->model = $values['model'] ?? null;
        $this->provider = $values['provider'];
    }
}
