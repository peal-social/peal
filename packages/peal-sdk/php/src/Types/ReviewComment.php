<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A comment on a post. A comment without a `parentId` starts a thread, and the others answer it. `text` is plain text: show it as text, never as markup.
 */
class ReviewComment extends JsonSerializableType
{
    /**
     * @var ?CommentAnchor $anchor What the thread is about. Set on a comment that starts a thread about one channel or some words; null on the others.
     */
    #[JsonProperty('anchor')]
    public ?CommentAnchor $anchor;

    /**
     * @var Reviewer $author Who wrote the comment.
     */
    #[JsonProperty('author')]
    public Reviewer $author;

    /**
     * @var DateTime $createdAt When the comment was written, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The comment's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $parentId The id of the comment that started the thread this one answers. Null on a comment that starts a thread.
     */
    #[JsonProperty('parentId')]
    public ?string $parentId;

    /**
     * @var string $postId The id of the post the comment is on.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var ?ReviewCommentResolved $resolved Who resolved the thread, and when. Set on the comment that started a thread once the thread is resolved; null otherwise.
     */
    #[JsonProperty('resolved')]
    public ?ReviewCommentResolved $resolved;

    /**
     * @var string $text The comment, in plain text.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   author: Reviewer,
     *   createdAt: DateTime,
     *   id: string,
     *   postId: string,
     *   text: string,
     *   anchor?: ?CommentAnchor,
     *   parentId?: ?string,
     *   resolved?: ?ReviewCommentResolved,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->anchor = $values['anchor'] ?? null;
        $this->author = $values['author'];
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->parentId = $values['parentId'] ?? null;
        $this->postId = $values['postId'];
        $this->resolved = $values['resolved'] ?? null;
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
