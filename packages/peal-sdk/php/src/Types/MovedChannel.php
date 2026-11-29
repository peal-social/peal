<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A channel moved, and what it left behind.
 */
class MovedChannel extends JsonSerializableType
{
    /**
     * @var Channel $channel The channel in the workspace it went to, under its new id.
     */
    #[JsonProperty('channel')]
    public Channel $channel;

    /**
     * @var int $postsLeft How many posts of the workspace it left still had it to go out on (awaiting approval, scheduled or being published). They fail there for this channel, as for a disconnected one, unless changed.
     */
    #[JsonProperty('postsLeft')]
    public int $postsLeft;

    /**
     * @param array{
     *   channel: Channel,
     *   postsLeft: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channel = $values['channel'];
        $this->postsLeft = $values['postsLeft'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
