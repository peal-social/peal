<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Union;

/**
 * A weekday and hour in the reading's time zone: how many of the channel's posts went live in it, and the median of what each was given.
 */
class BestTimesHour extends JsonSerializableType
{
    /**
     * @var int $hour The hour, from 0 to 23, in the reading's time zone.
     */
    #[JsonProperty('hour')]
    public int $hour;

    /**
     * @var (
     *    float
     *   |value-of<NonFiniteNumber>
     * )|null $median The median of what each of those posts was given: likes, reposts, replies and quotes together, those the platform gives. Null under 3 posts in the hour, or when the range has too few posts to rank (`enough` false).
     */
    #[JsonProperty('median'), Union('float', 'string', 'null')]
    public float|string|null $median;

    /**
     * @var int $posts How many of the channel's posts went live in that hour.
     */
    #[JsonProperty('posts')]
    public int $posts;

    /**
     * @var value-of<Weekday> $weekday The weekday, in the reading's time zone.
     */
    #[JsonProperty('weekday')]
    public string $weekday;

    /**
     * @param array{
     *   hour: int,
     *   posts: int,
     *   weekday: value-of<Weekday>,
     *   median?: (
     *    float
     *   |value-of<NonFiniteNumber>
     * )|null,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->hour = $values['hour'];
        $this->median = $values['median'] ?? null;
        $this->posts = $values['posts'];
        $this->weekday = $values['weekday'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
