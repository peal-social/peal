<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's media, newest first.
 */
class MediaPage extends JsonSerializableType
{
    /**
     * @var array<Media> $items The page's media, newest first.
     */
    #[JsonProperty('items'), ArrayType([Media::class])]
    public array $items;

    /**
     * @var ?string $nextCursor The cursor of the next page, to pass as `cursor`. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<Media>,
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
