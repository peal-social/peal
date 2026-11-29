<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * The range before, of the same length, which the trend compares with.
 */
class AnalyticsDashboardPrevious extends JsonSerializableType
{
    /**
     * @var DateTime $from The first day of the range before.
     */
    #[JsonProperty('from'), Date(Date::TYPE_DATE)]
    public DateTime $from;

    /**
     * @var DateTime $to The last day of the range before, included.
     */
    #[JsonProperty('to'), Date(Date::TYPE_DATE)]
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

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
