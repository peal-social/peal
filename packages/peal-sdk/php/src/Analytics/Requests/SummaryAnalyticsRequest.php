<?php

namespace Peal\Analytics\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class SummaryAnalyticsRequest extends JsonSerializableType
{
    /**
     * @var DateTime $from The range's first day, YYYY-MM-DD: at most 366 days before `to`, both included.
     */
    public DateTime $from;

    /**
     * @var string $timeZone The IANA time zone the days run in, such as Europe/Paris.
     */
    public string $timeZone;

    /**
     * @var DateTime $to The range's last day, YYYY-MM-DD, included.
     */
    public DateTime $to;

    /**
     * @param array{
     *   from: DateTime,
     *   timeZone: string,
     *   to: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->from = $values['from'];
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'];
    }
}
