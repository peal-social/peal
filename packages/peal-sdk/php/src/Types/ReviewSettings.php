<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A workspace's review settings.
 */
class ReviewSettings extends JsonSerializableType
{
    /**
     * @var value-of<ApprovalPolicy> $approvalPolicy Which of the workspace's posts wait for an approval before they are scheduled.
     */
    #[JsonProperty('approvalPolicy')]
    public string $approvalPolicy;

    /**
     * @param array{
     *   approvalPolicy: value-of<ApprovalPolicy>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approvalPolicy = $values['approvalPolicy'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
