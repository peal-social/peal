<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A change that could break a client, which the versioning policy allows only when decided on.
 */
class BreakingChange extends JsonSerializableType
{
    /**
     * @var string $change What changed.
     */
    #[JsonProperty('change')]
    public string $change;

    /**
     * @var string $reason Why it changed, and what clients do about it.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   change: string,
     *   reason: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->change = $values['change'];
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
