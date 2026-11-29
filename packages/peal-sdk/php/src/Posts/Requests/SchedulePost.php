<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

class SchedulePost extends JsonSerializableType
{
    /**
     * @var DateTime $at When the post goes out, in UTC (ISO 8601). A time less than a minute ago publishes now.
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public DateTime $at;

    /**
     * @var array<string> $channelIds The ids of the channels it goes to, one at least, as `channels.list` answers them.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var string $timeZone The IANA time zone the time was chosen in, such as `Europe/Paris`, which calendars show the post in. An offset such as `+01:00` is refused.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @param array{
     *   at: DateTime,
     *   channelIds: array<string>,
     *   timeZone: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->at = $values['at'];
        $this->channelIds = $values['channelIds'];
        $this->timeZone = $values['timeZone'];
    }
}
