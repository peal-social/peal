<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * Whether the workspace makes images, who makes them, and what one costs.
 */
class AssistantImagesStatus extends JsonSerializableType
{
    /**
     * @var array<value-of<ImageAspect>> $aspects The shapes an image can be made in.
     */
    #[JsonProperty('aspects'), ArrayType(['string'])]
    public array $aspects;

    /**
     * @var bool $available Whether images can be made: the workspace brought its own image provider, or the server has an image model. Clients hide images otherwise.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $dailyLimit How many of the day's requests images of the server's model may take: the day's limit, but none while the workspace's plan is on trial. Under `requestCost`, the workspace makes no image with it (AssistantQuotaExceeded). It bounds nothing while `source` is `workspace`.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var int $maxPromptLength The longest description an image is made from, in UTF-16 code units.
     */
    #[JsonProperty('maxPromptLength')]
    public int $maxPromptLength;

    /**
     * @var ?AssistantMonth $month On a server that bills, the month of the server's images. Null elsewhere, and while `source` is `workspace`.
     */
    #[JsonProperty('month')]
    public ?AssistantMonth $month;

    /**
     * @var ?value-of<AssistantOffReason> $reason Why images are off when the server could make them, or null.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var int $requestCost How many of the day's requests an image costs: 0 when `source` is `workspace`.
     */
    #[JsonProperty('requestCost')]
    public int $requestCost;

    /**
     * @var ?value-of<AssistantImageSource> $source Who makes the images, or null when nobody does (`available` false).
     */
    #[JsonProperty('source')]
    public ?string $source;

    /**
     * @param array{
     *   aspects: array<value-of<ImageAspect>>,
     *   available: bool,
     *   dailyLimit: int,
     *   maxPromptLength: int,
     *   requestCost: int,
     *   month?: ?AssistantMonth,
     *   reason?: ?value-of<AssistantOffReason>,
     *   source?: ?value-of<AssistantImageSource>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aspects = $values['aspects'];
        $this->available = $values['available'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->maxPromptLength = $values['maxPromptLength'];
        $this->month = $values['month'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->requestCost = $values['requestCost'];
        $this->source = $values['source'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
