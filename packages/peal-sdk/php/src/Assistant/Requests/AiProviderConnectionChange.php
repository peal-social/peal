<?php

namespace Peal\Assistant\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class AiProviderConnectionChange extends JsonSerializableType
{
    /**
     * @var ?string $apiKey The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored for this provider that can be read and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('apiKey')]
    public ?string $apiKey;

    /**
     * @var ?string $baseUrl Where the provider is reached, public HTTPS, 2048 characters at most. Left out, its own address; `openai-compatible` has none, and needs the one `/chat/completions` and `/images/generations` follow, such as `https://ai.example.com/v1`.
     */
    #[JsonProperty('baseUrl')]
    public ?string $baseUrl;

    /**
     * @param array{
     *   apiKey?: ?string,
     *   baseUrl?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->apiKey = $values['apiKey'] ?? null;
        $this->baseUrl = $values['baseUrl'] ?? null;
    }
}
