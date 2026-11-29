<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A workspace's analytics over a range of days, in one answer: the range and the one before it, the totals and followers of each with what changed, the same by channel and by platform, each day, and the posts people did the most with.
 */
class AnalyticsDashboard extends JsonSerializableType
{
    /**
     * @var FollowerChange $followers Followers at the end of the range, and their change over it.
     */
    #[JsonProperty('followers')]
    public FollowerChange $followers;

    /**
     * @var FollowerChange $previousFollowers Followers at the end of the range before, and their change over it.
     */
    #[JsonProperty('previousFollowers')]
    public FollowerChange $previousFollowers;

    /**
     * @var bool $previousKept Whether the range before is still all kept. False when a platform's terms keep its numbers for less than the range before goes back (Pinterest 90 days, LinkedIn pages a year): previousTotals and previousFollowers then miss what was deleted, and no change against them should be shown.
     */
    #[JsonProperty('previousKept')]
    public bool $previousKept;

    /**
     * @var DashboardTotals $previousTotals The totals of the posts published over the range before, of the same length.
     */
    #[JsonProperty('previousTotals')]
    public DashboardTotals $previousTotals;

    /**
     * @var DashboardTotals $totals The totals of the posts published over the range.
     */
    #[JsonProperty('totals')]
    public DashboardTotals $totals;

    /**
     * @var array<ChannelDashboard> $channels The same numbers, by channel.
     */
    #[JsonProperty('channels'), ArrayType([ChannelDashboard::class])]
    public array $channels;

    /**
     * @var array<DashboardDay> $days Every day of the range, in order.
     */
    #[JsonProperty('days'), ArrayType([DashboardDay::class])]
    public array $days;

    /**
     * @var DateTime $from The range's first day.
     */
    #[JsonProperty('from'), Date(Date::TYPE_DATE)]
    public DateTime $from;

    /**
     * @var array<PlatformDashboard> $platforms The same numbers, by platform.
     */
    #[JsonProperty('platforms'), ArrayType([PlatformDashboard::class])]
    public array $platforms;

    /**
     * @var AnalyticsDashboardPrevious $previous The range before, of the same length, which the trend compares with.
     */
    #[JsonProperty('previous')]
    public AnalyticsDashboardPrevious $previous;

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
     * @var array<TopPost> $topPosts The posts with the most engagement, as many as `topPosts` asked: 5 unless said, 25 at most.
     */
    #[JsonProperty('topPosts'), ArrayType([TopPost::class])]
    public array $topPosts;

    /**
     * @param array{
     *   followers: FollowerChange,
     *   previousFollowers: FollowerChange,
     *   previousKept: bool,
     *   previousTotals: DashboardTotals,
     *   totals: DashboardTotals,
     *   channels: array<ChannelDashboard>,
     *   days: array<DashboardDay>,
     *   from: DateTime,
     *   platforms: array<PlatformDashboard>,
     *   previous: AnalyticsDashboardPrevious,
     *   timeZone: string,
     *   to: DateTime,
     *   topPosts: array<TopPost>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->followers = $values['followers'];
        $this->previousFollowers = $values['previousFollowers'];
        $this->previousKept = $values['previousKept'];
        $this->previousTotals = $values['previousTotals'];
        $this->totals = $values['totals'];
        $this->channels = $values['channels'];
        $this->days = $values['days'];
        $this->from = $values['from'];
        $this->platforms = $values['platforms'];
        $this->previous = $values['previous'];
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'];
        $this->topPosts = $values['topPosts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
