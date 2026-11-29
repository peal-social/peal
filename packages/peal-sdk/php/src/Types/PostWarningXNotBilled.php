<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class PostWarningXNotBilled extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of its channels on X that the billing account cannot pay for now.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var value-of<AllowanceReason> $reason Why, as UsageAllowanceReached says it.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   reason: value-of<AllowanceReason>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
