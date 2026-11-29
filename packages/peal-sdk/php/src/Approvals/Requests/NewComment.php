<?php

namespace Peal\Approvals\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Approvals\Types\NewCommentAnchor;
use Peal\Core\Json\JsonProperty;

class NewComment extends JsonSerializableType
{
    /**
     * @var ?NewCommentAnchor $anchor What the new thread is about: the post on one channel, or some words of its text there. Leave it out for a comment on the whole post, and for an answer.
     */
    #[JsonProperty('anchor')]
    public ?NewCommentAnchor $anchor;

    /**
     * @var ?string $parentId The id of the comment that started the thread this one answers. Leave it out to start a thread.
     */
    #[JsonProperty('parentId')]
    public ?string $parentId;

    /**
     * @var string $text The comment, in plain text: 1 to 2000 characters, without NUL characters.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   text: string,
     *   anchor?: ?NewCommentAnchor,
     *   parentId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->anchor = $values['anchor'] ?? null;
        $this->parentId = $values['parentId'] ?? null;
        $this->text = $values['text'];
    }
}
