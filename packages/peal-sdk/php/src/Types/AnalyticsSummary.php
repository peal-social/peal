<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The workspace's posts published over a range of days, in a time zone: their latest counts, in all and by channel, what they gained each day, and the five people did the most with.
 */
class AnalyticsSummary extends JsonSerializableType
{
    /**
     * @var array<ChannelMetrics> $channels The latest counts of the range's posts, by channel.
     */
    #[JsonProperty('channels'), ArrayType([ChannelMetrics::class])]
    public array $channels;

    /**
     * @var array<EngagementDay> $days Every day of the range, in order.
     */
    #[JsonProperty('days'), ArrayType([EngagementDay::class])]
    public array $days;

    /**
     * @var DateTime $from The range's first day.
     */
    #[JsonProperty('from'), Date(Date::TYPE_DATE)]
    public DateTime $from;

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
     * @var array<TopPost> $topPosts The five posts of the range with the most engagement.
     */
    #[JsonProperty('topPosts'), ArrayType([TopPost::class])]
    public array $topPosts;

    /**
     * @var MetricTotals $totals The latest counts of all the range's posts, added up.
     */
    #[JsonProperty('totals')]
    public MetricTotals $totals;

    /**
     * @param array{
     *   channels: array<ChannelMetrics>,
     *   days: array<EngagementDay>,
     *   from: DateTime,
     *   timeZone: string,
     *   to: DateTime,
     *   topPosts: array<TopPost>,
     *   totals: MetricTotals,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'];
        $this->days = $values['days'];
        $this->from = $values['from'];
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'];
        $this->topPosts = $values['topPosts'];
        $this->totals = $values['totals'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
