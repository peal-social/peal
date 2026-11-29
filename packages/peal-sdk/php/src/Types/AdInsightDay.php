<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * What an ad account's ads did on one day of its calendar.
 */
class AdInsightDay extends JsonSerializableType
{
    /**
     * @var DateTime $day The day, on the account's calendar.
     */
    #[JsonProperty('day'), Date(Date::TYPE_DATE)]
    public DateTime $day;

    /**
     * @var PaidTotals $totals What the account's ads, or its campaigns on Google Ads, did that day.
     */
    #[JsonProperty('totals')]
    public PaidTotals $totals;

    /**
     * @param array{
     *   day: DateTime,
     *   totals: PaidTotals,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->day = $values['day'];
        $this->totals = $values['totals'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
