<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a thread is about when it is about less than the whole post: the post on one channel, or some words of its text there.
 */
class CommentAnchor extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel whose version of the post the thread is about.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?CommentSelection $selection The words of the post's text on that channel the thread is about. Null when it is about the post on that channel as a whole.
     */
    #[JsonProperty('selection')]
    public ?CommentSelection $selection;

    /**
     * @param array{
     *   channelId: string,
     *   selection?: ?CommentSelection,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->selection = $values['selection'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
