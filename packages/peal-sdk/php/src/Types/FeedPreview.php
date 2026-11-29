<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a preview read at an address: the feed's title and its newest items. Peal keeps none of it.
 */
class FeedPreview extends JsonSerializableType
{
    /**
     * @var array<FeedPreviewItem> $items The feed's 3 newest items.
     */
    #[JsonProperty('items'), ArrayType([FeedPreviewItem::class])]
    public array $items;

    /**
     * @var ?string $title What the feed calls itself; null when it gives no title.
     */
    #[JsonProperty('title')]
    public ?string $title;

    /**
     * @param array{
     *   items: array<FeedPreviewItem>,
     *   title?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->items = $values['items'];
        $this->title = $values['title'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
