<?php

namespace Peal\Links\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class GetLinksRequest extends JsonSerializableType
{
    /**
     * @var ?DateTime $from The first UTC day to count clicks on, YYYY-MM-DD. The period is at most 92 days, both ends included; the 30 days that end today when left out.
     */
    public ?DateTime $from;

    /**
     * @var ?DateTime $to The last UTC day to count clicks on, YYYY-MM-DD, included.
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
