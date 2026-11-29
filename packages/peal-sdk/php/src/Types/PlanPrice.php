<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A paid plan's prices, in cents of `Billing.currency`, excluding VAT.
 */
class PlanPrice extends JsonSerializableType
{
    /**
     * @var int $month The price of a month.
     */
    #[JsonProperty('month')]
    public int $month;

    /**
     * @var int $year The price of a year.
     */
    #[JsonProperty('year')]
    public int $year;

    /**
     * @param array{
     *   month: int,
     *   year: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->month = $values['month'];
        $this->year = $values['year'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
