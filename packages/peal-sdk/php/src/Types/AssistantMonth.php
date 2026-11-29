<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * One of the assistant's meters this calendar month (UTC), on a server that bills, for the server's models: what the billing account's month includes, what its workspaces used, the most they may use, and the price past the allowance.
 */
class AssistantMonth extends JsonSerializableType
{
    /**
     * @var int $allowance How many units the billing account's month includes.
     */
    #[JsonProperty('allowance')]
    public int $allowance;

    /**
     * @var Money $ceiling The most the account may spend past the allowance a month.
     */
    #[JsonProperty('ceiling')]
    public Money $ceiling;

    /**
     * @var int $most The most units it may use this month: the allowance, and what the ceiling pays for past it.
     */
    #[JsonProperty('most')]
    public int $most;

    /**
     * @var UnitPrice $price What units past the allowance cost: `cents` for every `per`, in US dollar cents excluding tax.
     */
    #[JsonProperty('price')]
    public UnitPrice $price;

    /**
     * @var bool $priceConfirmed Whether the allowance and the price are decided. While false, clients show them as coming.
     */
    #[JsonProperty('priceConfirmed')]
    public bool $priceConfirmed;

    /**
     * @var DateTime $resetsAt The first of next month, when the month's count starts again, in UTC (ISO 8601).
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @var int $used How many units the account's workspaces used this month.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   allowance: int,
     *   ceiling: Money,
     *   most: int,
     *   price: UnitPrice,
     *   priceConfirmed: bool,
     *   resetsAt: DateTime,
     *   used: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowance = $values['allowance'];
        $this->ceiling = $values['ceiling'];
        $this->most = $values['most'];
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
