<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A part of a post that is live on a channel.
 */
class LivePart extends JsonSerializableType
{
    /**
     * @var int $index The part's place in the post, from 0 (the first part).
     */
    #[JsonProperty('index')]
    public int $index;

    /**
     * @var ?string $permalink The part's address on the platform. Null when the platform gave none, or a member confirmed the part by hand without one.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var ?string $platformPostId The platform's id for the part. Null when Peal does not know it, as for a part a member confirmed by hand.
     */
    #[JsonProperty('platformPostId')]
    public ?string $platformPostId;

    /**
     * @var DateTime $publishedAt When the part went out, in UTC (ISO 8601).
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $publishedAt;

    /**
     * @param array{
     *   index: int,
     *   publishedAt: DateTime,
     *   permalink?: ?string,
     *   platformPostId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->index = $values['index'];
        $this->permalink = $values['permalink'] ?? null;
        $this->platformPostId = $values['platformPostId'] ?? null;
        $this->publishedAt = $values['publishedAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
