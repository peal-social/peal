<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The changes asked of a post once it was live, newest first.
 */
class LivePostChanges extends JsonSerializableType
{
    /**
     * @var array<LivePostChange> $items The changes, newest first.
     */
    #[JsonProperty('items'), ArrayType([LivePostChange::class])]
    public array $items;

    /**
     * @param array{
     *   items: array<LivePostChange>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->items = $values['items'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
