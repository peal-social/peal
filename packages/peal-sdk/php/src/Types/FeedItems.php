<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A feed's newest items, newest first.
 */
class FeedItems extends JsonSerializableType
{
    /**
     * @var array<FeedItem> $items The feed's 50 newest items at most, newest first.
     */
    #[JsonProperty('items'), ArrayType([FeedItem::class])]
    public array $items;

    /**
     * @param array{
     *   items: array<FeedItem>,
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
