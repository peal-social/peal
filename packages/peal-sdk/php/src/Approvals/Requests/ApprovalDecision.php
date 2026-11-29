<?php

namespace Peal\Approvals\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ApprovalDecision extends JsonSerializableType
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
     * @param array{
     *   approvalId: string,
     *   subjectHash: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approvalId = $values['approvalId'];
        $this->subjectHash = $values['subjectHash'];
    }
}
