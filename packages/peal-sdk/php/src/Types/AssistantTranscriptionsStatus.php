<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Whether the workspace transcribes its audio and videos, with the provider it chose and its own key, and how many it may still ask for today.
 */
class AssistantTranscriptionsStatus extends JsonSerializableType
{
    /**
     * @var bool $available Whether the workspace makes transcripts: a provider and a model are chosen for `transcription`, and its key can be read. Clients hide them otherwise.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $dailyLimit How many the workspace may ask for each UTC day.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var int $maxBytes The largest file a transcript is made of, in bytes.
     */
    #[JsonProperty('maxBytes')]
    public int $maxBytes;

    /**
     * @var ?value-of<AiProvider> $provider The provider chosen for transcripts, or null when none is.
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
     *   maxBytes: int,
     *   remaining: int,
     *   provider?: ?value-of<AiProvider>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->maxBytes = $values['maxBytes'];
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
