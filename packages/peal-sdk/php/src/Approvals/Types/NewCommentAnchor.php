<?php

namespace Peal\Approvals\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What the new thread is about: the post on one channel, or some words of its text there. Leave it out for a comment on the whole post, and for an answer.
 */
class NewCommentAnchor extends JsonSerializableType
{
    /**
     * @var string $channelId The id of one of the post's channels, whose version of the post the thread is about.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?NewCommentAnchorSelection $selection Some words of the post's text on the channel. Leave it out for a thread about the post on that channel as a whole.
     */
    #[JsonProperty('selection')]
    public ?NewCommentAnchorSelection $selection;

    /**
     * @param array{
     *   channelId: string,
     *   selection?: ?NewCommentAnchorSelection,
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
