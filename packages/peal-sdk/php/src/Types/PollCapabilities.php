<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The poll a post may ask on a platform with its first part, whose text is the question. A poll never goes beside a file.
 */
class PollCapabilities extends JsonSerializableType
{
    /**
     * @var TextLimit $choiceLimit The limit on each choice's text.
     */
    #[JsonProperty('choiceLimit')]
    public TextLimit $choiceLimit;

    /**
     * @var ?PollCapabilitiesDurationMinutes $durationMinutes How long a poll may stay open, in minutes. Null when the platform decides, whatever the post asks.
     */
    #[JsonProperty('durationMinutes')]
    public ?PollCapabilitiesDurationMinutes $durationMinutes;

    /**
     * @var int $maxChoices The most choices a poll offers.
     */
    #[JsonProperty('maxChoices')]
    public int $maxChoices;

    /**
     * @var int $minChoices The fewest choices a poll offers.
     */
    #[JsonProperty('minChoices')]
    public int $minChoices;

    /**
     * @var bool $multipleChoice Whether a poll may take several picks.
     */
    #[JsonProperty('multipleChoice')]
    public bool $multipleChoice;

    /**
     * @param array{
     *   choiceLimit: TextLimit,
     *   maxChoices: int,
     *   minChoices: int,
     *   multipleChoice: bool,
     *   durationMinutes?: ?PollCapabilitiesDurationMinutes,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->choiceLimit = $values['choiceLimit'];
        $this->durationMinutes = $values['durationMinutes'] ?? null;
        $this->maxChoices = $values['maxChoices'];
        $this->minChoices = $values['minChoices'];
        $this->multipleChoice = $values['multipleChoice'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
