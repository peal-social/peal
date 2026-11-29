<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Union;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The reviews of one location, the account a Google Business Profile channel posts as.
 */
class InboxReviewThread extends JsonSerializableType
{
    /**
     * @var (
     *    float
     *   |value-of<NonFiniteNumber>
     * )|null $averageRating The location's average rating, as Google gives it for the location as a whole. Null before the first read, or when Google does not say.
     */
    #[JsonProperty('averageRating'), Union('float', 'string', 'null')]
    public float|string|null $averageRating;

    /**
     * @var string $channelId The id of the location's channel.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var string $id The thread's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var value-of<InboxReviewThreadKind> $kind What the thread holds: always `reviews`.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var ?DateTime $lastCollectedAt When Peal last read the location's reviews, in UTC (ISO 8601). Null before the first read.
     */
    #[JsonProperty('lastCollectedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastCollectedAt;

    /**
     * @var ?DateTime $lastReviewAt When the latest review Peal keeps was written or changed, in UTC (ISO 8601). Null when it keeps none.
     */
    #[JsonProperty('lastReviewAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastReviewAt;

    /**
     * @var int $reviews How many of the location's reviews Peal keeps.
     */
    #[JsonProperty('reviews')]
    public int $reviews;

    /**
     * @var ?int $totalReviewCount How many reviews the location has on Google, kept or not. Null before the first read, or when Google does not say.
     */
    #[JsonProperty('totalReviewCount')]
    public ?int $totalReviewCount;

    /**
     * @var int $unanswered How many of the reviews Peal keeps wait for an answer.
     */
    #[JsonProperty('unanswered')]
    public int $unanswered;

    /**
     * @param array{
     *   channelId: string,
     *   id: string,
     *   kind: value-of<InboxReviewThreadKind>,
     *   reviews: int,
     *   unanswered: int,
     *   averageRating?: (
     *    float
     *   |value-of<NonFiniteNumber>
     * )|null,
     *   lastCollectedAt?: ?DateTime,
     *   lastReviewAt?: ?DateTime,
     *   totalReviewCount?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->averageRating = $values['averageRating'] ?? null;
        $this->channelId = $values['channelId'];
        $this->id = $values['id'];
        $this->kind = $values['kind'];
        $this->lastCollectedAt = $values['lastCollectedAt'] ?? null;
        $this->lastReviewAt = $values['lastReviewAt'] ?? null;
        $this->reviews = $values['reviews'];
        $this->totalReviewCount = $values['totalReviewCount'] ?? null;
        $this->unanswered = $values['unanswered'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
