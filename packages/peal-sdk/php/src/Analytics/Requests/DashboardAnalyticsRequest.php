<?php

namespace Peal\Analytics\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class DashboardAnalyticsRequest extends JsonSerializableType
{
    /**
     * @var ?string $days The range as a number of days ending today in `timeZone`: 7, 30 or 90. Give it, or `from` and `to`.
     */
    public ?string $days;

    /**
     * @var ?DateTime $from The range's first day, YYYY-MM-DD, with `to`: at most 366 days, both included.
     */
    public ?DateTime $from;

    /**
     * @var string $timeZone The IANA time zone the days run in, such as Europe/Paris.
     */
    public string $timeZone;

    /**
     * @var ?DateTime $to The range's last day, YYYY-MM-DD, included.
     */
    public ?DateTime $to;

    /**
     * @var ?string $topPosts How many posts to rank, from 0 to 25. 5 when left out.
     */
    public ?string $topPosts;

    /**
     * @param array{
     *   timeZone: string,
     *   days?: ?string,
     *   from?: ?DateTime,
     *   to?: ?DateTime,
     *   topPosts?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->days = $values['days'] ?? null;
        $this->from = $values['from'] ?? null;
        $this->timeZone = $values['timeZone'];
        $this->to = $values['to'] ?? null;
        $this->topPosts = $values['topPosts'] ?? null;
    }
}
