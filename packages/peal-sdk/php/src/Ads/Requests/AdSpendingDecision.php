<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\AdMoney;

class AdSpendingDecision extends JsonSerializableType
{
    /**
     * @var bool $enabled Whether the account may spend through Peal.
     */
    #[JsonProperty('enabled')]
    public bool $enabled;

    /**
     * @var ?AdMoney $monthlyCeiling The most the account's boosts may commit in one calendar month of its time zone: `amount` in minor units, and `currency`, which must be the account's. Required to turn spending on.
     */
    #[JsonProperty('monthlyCeiling')]
    public ?AdMoney $monthlyCeiling;

    /**
     * @param array{
     *   enabled: bool,
     *   monthlyCeiling?: ?AdMoney,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->enabled = $values['enabled'];
        $this->monthlyCeiling = $values['monthlyCeiling'] ?? null;
    }
}
