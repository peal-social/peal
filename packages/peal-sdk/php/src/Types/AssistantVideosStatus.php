<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Whether the workspace makes videos, with the provider it chose and its own key (the server's operator offers none), and how many it may still ask for today.
 */
class AssistantVideosStatus extends JsonSerializableType
{
    /**
     * @var bool $available Whether the workspace makes videos: a provider and a model are chosen for `video`, and its key can be read. Clients hide them otherwise.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $dailyLimit How many the workspace may ask for each UTC day.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var int $maxPromptLength The longest description a video is made from, in UTF-16 code units.
     */
    #[JsonProperty('maxPromptLength')]
    public int $maxPromptLength;

    /**
     * @var ?value-of<AiProvider> $provider The provider chosen for videos, whose `video` offer says the aspects, lengths and first frames it takes, or null when none is.
     */
    #[JsonProperty('provider')]
    public ?string $provider;

    /**
     * @var int $remaining How many the workspace may still ask for today. Midnight UTC starts the count again.
     */
    #[JsonProperty('remaining')]
    public int $remaining;

    /**
     * @param array{
     *   available: bool,
     *   dailyLimit: int,
     *   maxPromptLength: int,
     *   remaining: int,
     *   provider?: ?value-of<AiProvider>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->maxPromptLength = $values['maxPromptLength'];
        $this->provider = $values['provider'] ?? null;
        $this->remaining = $values['remaining'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
