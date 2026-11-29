<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's comment rules.
 */
class CommentRulePage extends JsonSerializableType
{
    /**
     * @var array<CommentRule> $items The comment rules on this page.
     */
    #[JsonProperty('items'), ArrayType([CommentRule::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page. Null on the last one.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<CommentRule>,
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
