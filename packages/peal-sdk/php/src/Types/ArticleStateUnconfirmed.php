<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

class ArticleStateUnconfirmed extends JsonSerializableType
{
    /**
     * @var DateTime $scheduledAt When Peal sends the article, in UTC (ISO 8601).
     */
    #[JsonProperty('scheduledAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $scheduledAt;

    /**
     * @var string $timeZone The IANA time zone the article is scheduled in.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @var DateTime $attemptedAt When Peal last tried to send it, in UTC (ISO 8601).
     */
    #[JsonProperty('attemptedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $attemptedAt;

    /**
     * @var value-of<UnconfirmedReason> $reason Why Peal cannot tell whether it reached the site.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   scheduledAt: DateTime,
     *   timeZone: string,
     *   attemptedAt: DateTime,
     *   reason: value-of<UnconfirmedReason>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->scheduledAt = $values['scheduledAt'];
        $this->timeZone = $values['timeZone'];
        $this->attemptedAt = $values['attemptedAt'];
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
