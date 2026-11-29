<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Something a workspace holds more of than its plan allows: `used` of `limit`, where the plan allows `allowed`.
 */
class Excess extends JsonSerializableType
{
    /**
     * @var int $allowed How much of it the plan allows.
     */
    #[JsonProperty('allowed')]
    public int $allowed;

    /**
     * @var value-of<HeldLimit> $limit The limit.
     */
    #[JsonProperty('limit')]
    public string $limit;

    /**
     * @var int $used How much of it the workspace holds.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   allowed: int,
     *   limit: value-of<HeldLimit>,
     *   used: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowed = $values['allowed'];
        $this->limit = $values['limit'];
        $this->used = $values['used'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
