<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * When one channel's posts did best over a range, by weekday and hour: a description of its past, never a prediction.
 */
class BestTimes extends JsonSerializableType
{
    /**
     * @var array<BestTimesHour> $best The best hours, 5 at most, by median then by posts; empty when the range has too few posts.
     */
    #[JsonProperty('best'), ArrayType([BestTimesHour::class])]
    public array $best;

    /**
     * @var array<BestTimesHour> $buckets Every weekday and hour with a post, by weekday then hour.
     */
    #[JsonProperty('buckets'), ArrayType([BestTimesHour::class])]
    public array $buckets;

    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var bool $counted Whether the platform gives any of likes, reposts, replies and quotes.
     */
    #[JsonProperty('counted')]
    public bool $counted;

    /**
     * @var int $days How many days were read: those asked, or fewer where the platform lets Peal keep less.
     */
    #[JsonProperty('days')]
    public int $days;

    /**
     * @var bool $enough Whether the range holds enough posts to rank its hours.
     */
    #[JsonProperty('enough')]
    public bool $enough;

    /**
     * @var DateTime $from The range's first day.
     */
    #[JsonProperty('from'), Date(Date::TYPE_DATE)]
    public DateTime $from;

    /**
     * @var int $minimumPosts The fewest posts the range needs for its hours to be ranked.
     */
    #[JsonProperty('minimumPosts')]
    public int $minimumPosts;

    /**
     * @var int $minimumPostsPerHour The fewest posts an hour needs to have a median.
     */
    #[JsonProperty('minimumPostsPerHour')]
    public int $minimumPostsPerHour;

    /**
     * @var value-of<Platform> $platform The channel's platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var int $posts How many posts were weighed.
     */
    #[JsonProperty('posts')]
    public int $posts;

    /**
     * @var int $recent How many posts were left out because they went live less than 48 hours ago.
     */
    #[JsonProperty('recent')]
    public int $recent;

    /**
     * @var string $timeZone The IANA time zone the days run in, such as Europe/Paris.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @var DateTime $to The range's last day, included.
     */
    #[JsonProperty('to'), Date(Date::TYPE_DATE)]
    public DateTime $to;

    /**
     * @param array{
     *   best: array<BestTimesHour>,
     *   buckets: array<BestTimesHour>,
     *   channelId: string,
     *   counted: bool,
     *   days: int,
     *   enough: bool,
     *   from: DateTime,
     *   minimumPosts: int,
     *   minimumPostsPerHour: int,
     *   platform: value-of<Platform>,
     *   posts: int,
     *   recent: int,
     *   timeZone: string,
     *   to: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->best = $values['best'];
        $this->buckets = $values['buckets'];
        $this->channelId = $values['channelId'];
        $this->counted = $values['counted'];
        $this->days = $values['days'];
        $this->enough = $values['enough'];
        $this->from = $values['from'];
        $this->minimumPosts = $values['minimumPosts'];
        $this->minimumPostsPerHour = $values['minimumPostsPerHour'];
        $this->platform = $values['platform'];
        $this->posts = $values['posts'];
        $this->recent = $values['recent'];
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
