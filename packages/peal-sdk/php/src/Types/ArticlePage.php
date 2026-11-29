<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's articles, newest first.
 */
class ArticlePage extends JsonSerializableType
{
    /**
     * @var array<Article> $items The page's articles, newest first.
     */
    #[JsonProperty('items'), ArrayType([Article::class])]
    public array $items;

    /**
     * @var ?string $nextCursor The cursor of the next page, to pass as `cursor`. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<Article>,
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
