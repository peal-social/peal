<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What asking to unpublish a whole post made: a change on each channel where it can be, and why not on the others.
 */
class PostUnpublish extends JsonSerializableType
{
    /**
     * @var array<LivePostChange> $changes The change made on each channel where it can be unpublished.
     */
    #[JsonProperty('changes'), ArrayType([LivePostChange::class])]
    public array $changes;

    /**
     * @var array<LivePostRefusedTarget> $refused The channels where it cannot be, each with why.
     */
    #[JsonProperty('refused'), ArrayType([LivePostRefusedTarget::class])]
    public array $refused;

    /**
     * @param array{
     *   changes: array<LivePostChange>,
     *   refused: array<LivePostRefusedTarget>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->changes = $values['changes'];
        $this->refused = $values['refused'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
