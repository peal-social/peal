<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A channel of the post that could not be unpublished, and why.
 */
class LivePostRefusedTarget extends JsonSerializableType
{
    /**
     * @var value-of<LivePostRefusal> $reason Why it could not be unpublished there.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @var string $targetId The id of the post's target on that channel.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @param array{
     *   reason: value-of<LivePostRefusal>,
     *   targetId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->reason = $values['reason'];
        $this->targetId = $values['targetId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
