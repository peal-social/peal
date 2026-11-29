<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Whether the workspace makes voice-overs, with the provider it chose and its own key (the server's operator offers none), and how many it may still ask for today.
 */
class AssistantVoiceoversStatus extends JsonSerializableType
{
    /**
     * @var bool $available Whether the workspace makes voice-overs: a provider and a model are chosen for `speech`, and its key can be read. Clients hide them otherwise.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $dailyLimit How many the workspace may ask for each UTC day.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var int $maxTextLength The longest text a voice-over is made from, in UTF-16 code units.
     */
    #[JsonProperty('maxTextLength')]
    public int $maxTextLength;

    /**
     * @var ?value-of<AiProvider> $provider The provider chosen for voice-overs, whose `speech` offer says the voices it suggests, or null when none is.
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
     *   maxTextLength: int,
     *   remaining: int,
     *   provider?: ?value-of<AiProvider>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->maxTextLength = $values['maxTextLength'];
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
