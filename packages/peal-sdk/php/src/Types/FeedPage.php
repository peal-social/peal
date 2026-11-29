<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's feeds, oldest first.
 */
class FeedPage extends JsonSerializableType
{
    /**
     * @var array<Feed> $items The feeds of this page, oldest first.
     */
    #[JsonProperty('items'), ArrayType([Feed::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page; null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<Feed>,
     *   nextCursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->items = $values['items'];
        $this->nextCursor = $values['nextCursor'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
