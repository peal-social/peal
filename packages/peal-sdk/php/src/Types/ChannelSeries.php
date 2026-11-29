<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A channel's numbers day by day over a range.
 */
class ChannelSeries extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var array<ChannelDay> $days Every day of the range, in order.
     */
    #[JsonProperty('days'), ArrayType([ChannelDay::class])]
    public array $days;

    /**
     * @var FollowerChange $followers The channel's followers at the end of the range, and their change over it.
     */
    #[JsonProperty('followers')]
    public FollowerChange $followers;

    /**
     * @var DateTime $from The range's first day.
     */
    #[JsonProperty('from'), Date(Date::TYPE_DATE)]
    public DateTime $from;

    /**
     * @var ?value-of<Platform> $platform The channel's platform; null for a channel that left the workspace before Peal noted it.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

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
     * @var DashboardTotals $totals The totals of the channel's posts published over the range.
     */
    #[JsonProperty('totals')]
    public DashboardTotals $totals;

    /**
     * @param array{
     *   channelId: string,
     *   days: array<ChannelDay>,
     *   followers: FollowerChange,
     *   from: DateTime,
     *   timeZone: string,
     *   to: DateTime,
     *   totals: DashboardTotals,
     *   platform?: ?value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->days = $values['days'];
        $this->followers = $values['followers'];
        $this->from = $values['from'];
        $this->platform = $values['platform'] ?? null;
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'];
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
