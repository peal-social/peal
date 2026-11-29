<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class LookupResultPinterestBoards extends JsonSerializableType
{
    /**
     * @var array<PinterestBoard> $items The items of this page.
     */
    #[JsonProperty('items'), ArrayType([PinterestBoard::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<PinterestBoard>,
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
