<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

class ArticleStatePublishing extends JsonSerializableType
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
     * @var DateTime $since When Peal started sending it, in UTC (ISO 8601).
     */
    #[JsonProperty('since'), Date(Date::TYPE_DATETIME)]
    public DateTime $since;

    /**
     * @param array{
     *   scheduledAt: DateTime,
     *   timeZone: string,
     *   since: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->scheduledAt = $values['scheduledAt'];
        $this->timeZone = $values['timeZone'];
        $this->since = $values['since'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
