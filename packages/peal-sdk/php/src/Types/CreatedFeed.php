<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A feed just added, and how many items it already held.
 */
class CreatedFeed extends JsonSerializableType
{
    /**
     * @var Feed $feed The feed just added.
     */
    #[JsonProperty('feed')]
    public Feed $feed;

    /**
     * @var int $seen How many items the feed held when it was added. Peal records them as seen and never makes posts from them.
     */
    #[JsonProperty('seen')]
    public int $seen;

    /**
     * @param array{
     *   feed: Feed,
     *   seen: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->feed = $values['feed'];
        $this->seen = $values['seen'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
