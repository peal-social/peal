<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A meter of the billing account this calendar month (UTC), across its workspaces. Without a payment method, the meter pauses at its allowance until `resetsAt`.
 */
class BillingMeter extends JsonSerializableType
{
    /**
     * @var int $allowance The units the month includes.
     */
    #[JsonProperty('allowance')]
    public int $allowance;

    /**
     * @var ?int $billable The units past the allowance billed this month: none without a payment method, which never passes it. Null for a workspace that does not bill the account, which reads no money of it.
     */
    #[JsonProperty('billable')]
    public ?int $billable;

    /**
     * @var ?Money $ceiling The most the account spends past the allowance a month, for a meter whose group has a ceiling. Null for none, and for a workspace that does not bill the account.
     */
    #[JsonProperty('ceiling')]
    public ?Money $ceiling;

    /**
     * @var ?Money $estimate What `billable` costs so far, excluding tax. Null for a workspace that does not bill the account.
     */
    #[JsonProperty('estimate')]
    public ?Money $estimate;

    /**
     * @var ?value-of<SpendGroup> $group The group whose ceiling bounds the meter. Null for none.
     */
    #[JsonProperty('group')]
    public ?string $group;

    /**
     * @var value-of<Meter> $meter The meter.
     */
    #[JsonProperty('meter')]
    public string $meter;

    /**
     * @var ?int $most The most units the account may use this month. Null for no end.
     */
    #[JsonProperty('most')]
    public ?int $most;

    /**
     * @var UnitPrice $price What units past the allowance cost: `cents` for every `per`.
     */
    #[JsonProperty('price')]
    public UnitPrice $price;

    /**
     * @var bool $priceConfirmed Whether the allowance and the price are decided. When false they are placeholders, shown as coming.
     */
    #[JsonProperty('priceConfirmed')]
    public bool $priceConfirmed;

    /**
     * @var DateTime $resetsAt When the meter counts from zero: the first of next month, 00:00 UTC (ISO 8601).
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @var int $used The units used this month.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   allowance: int,
     *   meter: value-of<Meter>,
     *   price: UnitPrice,
     *   priceConfirmed: bool,
     *   resetsAt: DateTime,
     *   used: int,
     *   billable?: ?int,
     *   ceiling?: ?Money,
     *   estimate?: ?Money,
     *   group?: ?value-of<SpendGroup>,
     *   most?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowance = $values['allowance'];
        $this->billable = $values['billable'] ?? null;
        $this->ceiling = $values['ceiling'] ?? null;
        $this->estimate = $values['estimate'] ?? null;
        $this->group = $values['group'] ?? null;
        $this->meter = $values['meter'];
        $this->most = $values['most'] ?? null;
        $this->price = $values['price'];
        $this->priceConfirmed = $values['priceConfirmed'];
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
