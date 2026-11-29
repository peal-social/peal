<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A provider the workspace connected with a key of its own: where it is reached, and that its key is kept. The key is never shown. What the workspace uses it for is `assistant.models`' to say.
 */
class AiProviderConnection extends JsonSerializableType
{
    /**
     * @var string $baseUrl Where the provider is reached: its own address, or the one the workspace gave, such as a proxy's. Each use's address follows from it.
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
     * @var value-of<AiProvider> $provider The provider.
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
