<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A count that starts again from zero at `resetsAt`.
 */
class PeriodUsage extends JsonSerializableType
{
    /**
     * @var DateTime $resetsAt When the count starts again from zero, in UTC (ISO 8601).
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @var int $used How many were used so far.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   resetsAt: DateTime,
     *   used: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->resetsAt = $values['resetsAt'];
        $this->used = $values['used'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
