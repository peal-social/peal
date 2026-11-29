<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The words of a post's text a comment is about. Positions count UTF-16 code units from the start of the text, from 0.
 */
class CommentSelection extends JsonSerializableType
{
    /**
     * @var ?CommentSelectionLocated $located Where the words are in the text the post has on the channel now. Null once the text no longer holds them: the comment then keeps the quote alone.
     */
    #[JsonProperty('located')]
    public ?CommentSelectionLocated $located;

    /**
     * @var string $quote The words, as they were when the comment was written.
     */
    #[JsonProperty('quote')]
    public string $quote;

    /**
     * @var int $start Where the words started when the comment was written.
     */
    #[JsonProperty('start')]
    public int $start;

    /**
     * @param array{
     *   quote: string,
     *   start: int,
     *   located?: ?CommentSelectionLocated,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->located = $values['located'] ?? null;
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
