<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * Where a post's parts are on a channel. Parts go out in order, and nothing is sent after one that failed, was cancelled or has no confirmed outcome. A repost sends from the part that stopped, never one that is live; a target failed as `partsNotSent` takes none.
 */
class TargetParts extends JsonSerializableType
{
    /**
     * @var int $count How many parts the post has on the channel: 1 for a post alone.
     */
    #[JsonProperty('count')]
    public int $count;

    /**
     * @var array<LivePart> $live The parts that are live on the channel, in order. On a target that is not published, the part that stopped is the one after the last live.
     */
    #[JsonProperty('live'), ArrayType([LivePart::class])]
    public array $live;

    /**
     * @param array{
     *   count: int,
     *   live: array<LivePart>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->count = $values['count'];
        $this->live = $values['live'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
