<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's channels, oldest first.
 */
class ChannelPage extends JsonSerializableType
{
    /**
     * @var ChannelPageCounts $counts How many channels match the `platform` and `q` asked for, by status, whatever `status` asked for.
     */
    #[JsonProperty('counts')]
    public ChannelPageCounts $counts;

    /**
     * @var array<Channel> $items The channels of this page, oldest first.
     */
    #[JsonProperty('items'), ArrayType([Channel::class])]
    public array $items;

    /**
     * @var ?string $nextCursor Pass it as `cursor`, with the same filters, for the next page. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   counts: ChannelPageCounts,
     *   items: array<Channel>,
     *   nextCursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->counts = $values['counts'];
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
