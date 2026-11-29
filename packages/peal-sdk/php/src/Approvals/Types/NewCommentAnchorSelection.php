<?php

namespace Peal\Approvals\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Some words of the post's text on the channel. Leave it out for a thread about the post on that channel as a whole.
 */
class NewCommentAnchorSelection extends JsonSerializableType
{
    /**
     * @var string $quote The words the thread is about, as the post's text on the channel holds them: 1 to 500 characters.
     */
    #[JsonProperty('quote')]
    public string $quote;

    /**
     * @var int $start Where the words start in the post's text on the channel, in UTF-16 code units from 0. The text must hold `quote` there.
     */
    #[JsonProperty('start')]
    public int $start;

    /**
     * @param array{
     *   quote: string,
     *   start: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->quote = $values['quote'];
        $this->start = $values['start'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
