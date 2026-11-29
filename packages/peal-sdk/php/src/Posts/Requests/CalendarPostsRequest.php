<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class CalendarPostsRequest extends JsonSerializableType
{
    /**
     * @var DateTime $from The start of the range, included, in UTC (ISO 8601). At most 62 days before `to`.
     */
    public DateTime $from;

    /**
     * @var DateTime $to The end of the range, excluded, in UTC (ISO 8601). After `from`, 62 days at most.
     */
    public DateTime $to;

    /**
     * @param array{
     *   from: DateTime,
     *   to: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->from = $values['from'];
        $this->to = $values['to'];
    }
}
