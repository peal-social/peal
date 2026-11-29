<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's short links, with their clicks.
 */
class ShortLinkPage extends JsonSerializableType
{
    /**
     * @var array<ShortLink> $items The page's short links, newest first.
     */
    #[JsonProperty('items'), ArrayType([ShortLink::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page; null on the last one.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @var ShortLinkPeriod $period The days the clicks were counted over.
     */
    #[JsonProperty('period')]
    public ShortLinkPeriod $period;

    /**
     * @param array{
     *   items: array<ShortLink>,
     *   period: ShortLinkPeriod,
     *   nextCursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->items = $values['items'];
        $this->nextCursor = $values['nextCursor'] ?? null;
        $this->period = $values['period'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
