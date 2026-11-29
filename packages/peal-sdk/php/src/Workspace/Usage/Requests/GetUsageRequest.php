<?php

namespace Peal\Workspace\Usage\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class GetUsageRequest extends JsonSerializableType
{
    /**
     * @var ?DateTime $from The first day of the period, in UTC. Left out with `to`, the period is the 30 days that end today.
     */
    public ?DateTime $from;

    /**
     * @var ?DateTime $to The last day of the period, in UTC. The period holds 92 days at most, both ends included.
     */
    public ?DateTime $to;

    /**
     * @param array{
     *   from?: ?DateTime,
     *   to?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->from = $values['from'] ?? null;
        $this->to = $values['to'] ?? null;
    }
}
