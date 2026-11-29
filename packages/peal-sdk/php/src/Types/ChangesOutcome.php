<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What asking for changes did: the post is a draft again, with the comment.
 */
class ChangesOutcome extends JsonSerializableType
{
    /**
     * @var ApprovalRequest $approval The approval request, now `changesRequested`.
     */
    #[JsonProperty('approval')]
    public ApprovalRequest $approval;

    /**
     * @var ReviewComment $comment The comment that says what to change.
     */
    #[JsonProperty('comment')]
    public ReviewComment $comment;

    /**
     * @param array{
     *   approval: ApprovalRequest,
     *   comment: ReviewComment,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approval = $values['approval'];
        $this->comment = $values['comment'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
