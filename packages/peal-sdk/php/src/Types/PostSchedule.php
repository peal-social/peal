<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * When a post goes out: the instant, and the IANA time zone it was chosen in.
 */
class PostSchedule extends JsonSerializableType
{
    /**
     * @var DateTime $at When the post goes out, in UTC (ISO 8601). Sent to move a post, a time less than a minute ago publishes now.
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public DateTime $at;

    /**
     * @var string $timeZone The IANA time zone the time was chosen in, such as `Europe/Paris`, which calendars show the post in. An offset such as `+01:00` is refused.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @param array{
     *   at: DateTime,
     *   timeZone: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->at = $values['at'];
        $this->timeZone = $values['timeZone'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
