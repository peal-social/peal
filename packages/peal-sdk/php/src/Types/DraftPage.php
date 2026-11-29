<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of drafts, newest first.
 */
class DraftPage extends JsonSerializableType
{
    /**
     * @var array<Post> $items The drafts of the page, newest first.
     */
    #[JsonProperty('items'), ArrayType([Post::class])]
    public array $items;

    /**
     * @var ?string $nextCursor The cursor of the next page, to send as `cursor`. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<Post>,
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
