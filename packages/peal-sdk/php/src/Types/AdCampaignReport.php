<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * An ad account's campaigns over a range of days of its calendar, with what each did.
 */
class AdCampaignReport extends JsonSerializableType
{
    /**
     * @var AdAccount $account The ad account the report is about.
     */
    #[JsonProperty('account')]
    public AdAccount $account;

    /**
     * @var DateTime $from The first day the report covers, on the account's calendar (its time zone).
     */
    #[JsonProperty('from'), Date(Date::TYPE_DATE)]
    public DateTime $from;

    /**
     * @var array<AdCampaign> $rows The account's campaigns, a thousand at most, each with what it did over the days.
     */
    #[JsonProperty('rows'), ArrayType([AdCampaign::class])]
    public array $rows;

    /**
     * @var DateTime $to The last day the report covers, included, on the account's calendar.
     */
    #[JsonProperty('to'), Date(Date::TYPE_DATE)]
    public DateTime $to;

    /**
     * @param array{
     *   account: AdAccount,
     *   from: DateTime,
     *   rows: array<AdCampaign>,
     *   to: DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'];
        $this->from = $values['from'];
        $this->rows = $values['rows'];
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
