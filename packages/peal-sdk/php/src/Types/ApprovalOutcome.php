<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What approving a post did: the post is scheduled, or, when `late`, back to draft and still approved.
 */
class ApprovalOutcome extends JsonSerializableType
{
    /**
     * @var ApprovalRequest $approval The approval request, now `approved`.
     */
    #[JsonProperty('approval')]
    public ApprovalRequest $approval;

    /**
     * @var bool $late Whether the approval came after the time asked for, by more than a minute. When true, nothing was published: the post is back to draft, still approved, for a member to give it a new time.
     */
    #[JsonProperty('late')]
    public bool $late;

    /**
     * @param array{
     *   approval: ApprovalRequest,
     *   late: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approval = $values['approval'];
        $this->late = $values['late'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
