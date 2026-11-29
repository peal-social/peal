<?php

namespace Peal\Assistant\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\AiImageProvider;

class ImageProviderChange extends JsonSerializableType
{
    /**
     * @var ?string $apiKey The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('apiKey')]
    public ?string $apiKey;

    /**
     * @var ?string $baseUrl The API's base address, public HTTPS, 2048 characters at most: for `openai-compatible`, the one `/images/generations` follows, such as `https://images.example.com/v1`. Left out, the provider's own address; `openai-compatible` has none, and needs it.
     */
    #[JsonProperty('baseUrl')]
    public ?string $baseUrl;

    /**
     * @var string $model The model the provider is asked for, on one line, 200 characters at most.
     */
    #[JsonProperty('model')]
    public string $model;

    /**
     * @var ?value-of<AiImageProvider> $provider The provider by name, which sets the API it speaks and its default address. `openai-compatible` when left out.
     */
    #[JsonProperty('provider')]
    public ?string $provider;

    /**
     * @param array{
     *   model: string,
     *   apiKey?: ?string,
     *   baseUrl?: ?string,
     *   provider?: ?value-of<AiImageProvider>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiKey = $values['apiKey'] ?? null;
        $this->baseUrl = $values['baseUrl'] ?? null;
        $this->model = $values['model'];
        $this->provider = $values['provider'] ?? null;
    }
}
