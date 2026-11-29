<?php

namespace Peal\Approvals\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ChangesRequest extends JsonSerializableType
{
    /**
     * @var string $approvalId The `id` of the pending approval, as the review you read gave it.
     */
    #[JsonProperty('approvalId')]
    public string $approvalId;

    /**
     * @var string $subjectHash The `subjectHash` of the pending approval, as the review you read gave it, 128 characters at most. When the post was asked for again or changed since, nothing is decided (ApprovalChanged): read it again.
     */
    #[JsonProperty('subjectHash')]
    public string $subjectHash;

    /**
     * @var string $comment What to change, kept as a comment on the post: plain text, 1 to 2000 characters, without NUL characters.
     */
    #[JsonProperty('comment')]
    public string $comment;

    /**
     * @param array{
     *   approvalId: string,
     *   subjectHash: string,
     *   comment: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approvalId = $values['approvalId'];
        $this->subjectHash = $values['subjectHash'];
        $this->comment = $values['comment'];
    }
}
