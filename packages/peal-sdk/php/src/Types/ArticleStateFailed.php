<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

class ArticleStateFailed extends JsonSerializableType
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
     * @var ?string $code The site's own error code, for support, or null.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var DateTime $failedAt When it failed, in UTC (ISO 8601).
     */
    #[JsonProperty('failedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $failedAt;

    /**
     * @var value-of<FailureReason> $reason Why it failed.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   scheduledAt: DateTime,
     *   timeZone: string,
     *   failedAt: DateTime,
     *   reason: value-of<FailureReason>,
     *   code?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->scheduledAt = $values['scheduledAt'];
        $this->timeZone = $values['timeZone'];
        $this->code = $values['code'] ?? null;
        $this->failedAt = $values['failedAt'];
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
