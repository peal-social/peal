<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The text provider a workspace brought: the API it speaks, where its drafts go and which model is asked. Its key is never shown.
 */
class TextProvider extends JsonSerializableType
{
    /**
     * @var string $baseUrl Where the provider is reached, a public HTTPS address of 2048 characters at most. The drafts go there.
     */
    #[JsonProperty('baseUrl')]
    public string $baseUrl;

    /**
     * @var bool $keySet Always true: a key is stored. Peal never shows it again.
     */
    #[JsonProperty('keySet')]
    public bool $keySet;

    /**
     * @var bool $keyUnreadable Whether the stored key can no longer be read (the server's keys changed). It must then be typed again.
     */
    #[JsonProperty('keyUnreadable')]
    public bool $keyUnreadable;

    /**
     * @var value-of<TextProviderKind> $kind The API the provider speaks.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var string $model The model the provider is asked for.
     */
    #[JsonProperty('model')]
    public string $model;

    /**
     * @var value-of<AiProvider> $provider The provider by name. One saved before providers had names reads as its kind's: `anthropic`, else `openai-compatible`.
     */
    #[JsonProperty('provider')]
    public string $provider;

    /**
     * @var DateTime $updatedAt When the settings were last saved, in UTC (ISO 8601).
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $updatedAt;

    /**
     * @param array{
     *   baseUrl: string,
     *   keySet: bool,
     *   keyUnreadable: bool,
     *   kind: value-of<TextProviderKind>,
     *   model: string,
     *   provider: value-of<AiProvider>,
     *   updatedAt: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->baseUrl = $values['baseUrl'];
        $this->keySet = $values['keySet'];
        $this->keyUnreadable = $values['keyUnreadable'];
        $this->kind = $values['kind'];
        $this->model = $values['model'];
        $this->provider = $values['provider'];
        $this->updatedAt = $values['updatedAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
