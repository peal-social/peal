<?php

namespace Peal\Assistant\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\TextProviderKind;
use Peal\Types\AiProvider;

class TextProviderChange extends JsonSerializableType
{
    /**
     * @var ?string $apiKey The provider's key: visible ASCII without spaces, 500 characters at most. Required unless the workspace has one stored and `baseUrl` stays exactly the same, when the stored one is kept. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('apiKey')]
    public ?string $apiKey;

    /**
     * @var ?string $baseUrl The API's base address, public HTTPS, 2048 characters at most: `https://api.anthropic.com` for Anthropic, which `/v1/messages` follows; for an OpenAI-compatible endpoint, the one `/chat/completions` follows, such as `https://text.example.com/v1`. Left out, the provider's own address; `openai-compatible` has none, and needs it.
     */
    #[JsonProperty('baseUrl')]
    public ?string $baseUrl;

    /**
     * @var ?value-of<TextProviderKind> $kind The API it speaks, read only when `provider` is left out: `anthropic` names Anthropic, `openai-compatible` (or nothing) another endpoint.
     */
    #[JsonProperty('kind')]
    public ?string $kind;

    /**
     * @var string $model The model the provider is asked for, on one line, 200 characters at most.
     */
    #[JsonProperty('model')]
    public string $model;

    /**
     * @var ?value-of<AiProvider> $provider The provider by name, which sets the API it speaks and its default address. Left out, `kind` says it.
     */
    #[JsonProperty('provider')]
    public ?string $provider;

    /**
     * @param array{
     *   model: string,
     *   apiKey?: ?string,
     *   baseUrl?: ?string,
     *   kind?: ?value-of<TextProviderKind>,
     *   provider?: ?value-of<AiProvider>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiKey = $values['apiKey'] ?? null;
        $this->baseUrl = $values['baseUrl'] ?? null;
        $this->kind = $values['kind'] ?? null;
        $this->model = $values['model'];
        $this->provider = $values['provider'] ?? null;
    }
}
