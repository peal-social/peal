<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A poll the post asks its readers with its first part, whose text is the question. It goes where the platform takes one (`poll` in its capabilities: X, Mastodon, Threads); scheduling refuses it anywhere else (`pollNotSupported`), and past each of the platform's bounds. A draft may hold it unfinished.
 */
class Poll extends JsonSerializableType
{
    /**
     * @var array<string> $choices The choices, in order, 4 at most, each 200 characters at most. Each platform's own bounds are checked when the post is scheduled.
     */
    #[JsonProperty('choices'), ArrayType(['string'])]
    public array $choices;

    /**
     * @var int $durationMinutes How many minutes the poll stays open, from 1 to 43829.
     */
    #[JsonProperty('durationMinutes')]
    public int $durationMinutes;

    /**
     * @var ?bool $multipleChoice Whether a reader may pick several choices. Left out, false.
     */
    #[JsonProperty('multipleChoice')]
    public ?bool $multipleChoice;

    /**
     * @param array{
     *   choices: array<string>,
     *   durationMinutes: int,
     *   multipleChoice?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->choices = $values['choices'];
        $this->durationMinutes = $values['durationMinutes'];
        $this->multipleChoice = $values['multipleChoice'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
