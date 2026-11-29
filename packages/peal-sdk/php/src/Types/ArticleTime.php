<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * When an article goes out: at `at`, or now when it is left out, with the time zone it is scheduled in.
 */
class ArticleTime extends JsonSerializableType
{
    /**
     * @var ?DateTime $at When Peal sends the article, in UTC (ISO 8601); it must not have passed. Left out, now.
     */
    #[JsonProperty('at'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $at;

    /**
     * @var string $timeZone The IANA time zone the article is scheduled in, such as `Europe/Paris` (InvalidTimeZone otherwise).
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @param array{
     *   timeZone: string,
     *   at?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->at = $values['at'] ?? null;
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
