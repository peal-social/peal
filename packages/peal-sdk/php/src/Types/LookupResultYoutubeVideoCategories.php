<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class LookupResultYoutubeVideoCategories extends JsonSerializableType
{
    /**
     * @var array<YouTubeVideoCategory> $items The items of this page.
     */
    #[JsonProperty('items'), ArrayType([YouTubeVideoCategory::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<YouTubeVideoCategory>,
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
