<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the locations that have reviews.
 */
class InboxReviewThreadPage extends JsonSerializableType
{
    /**
     * @var array<InboxReviewThread> $items The locations on this page.
     */
    #[JsonProperty('items'), ArrayType([InboxReviewThread::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page. Null on the last one.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   items: array<InboxReviewThread>,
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
