<?php

namespace Peal\Partner\CustomerUsage\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class GetCustomerUsageRequest extends JsonSerializableType
{
    /**
     * @var ?string $before The `next` of the page before, as it was answered, for the next page. The first page when left out.
     */
    public ?string $before;

    /**
     * @var ?DateTime $from The first day of the period, in UTC. Left out with `to`, the period is the 30 days that end today.
     */
    public ?DateTime $from;

    /**
     * @var ?string $limit How many workspaces to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?DateTime $to The last day of the period, in UTC. The period holds 92 days at most, both ends included.
     */
    public ?DateTime $to;

    /**
     * @param array{
     *   before?: ?string,
     *   from?: ?DateTime,
     *   limit?: ?string,
     *   to?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->before = $values['before'] ?? null;
        $this->from = $values['from'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->to = $values['to'] ?? null;
    }
}
