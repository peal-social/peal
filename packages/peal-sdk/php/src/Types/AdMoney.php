<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An amount of money: a whole number of the currency's minor units, and its currency.
 */
class AdMoney extends JsonSerializableType
{
    /**
     * @var int $amount The amount, a whole number of the currency's minor units: cents for EUR and USD.
     */
    #[JsonProperty('amount')]
    public int $amount;

    /**
     * @var string $currency The amount's currency, an ISO 4217 code in capitals.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @param array{
     *   amount: int,
     *   currency: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->amount = $values['amount'];
        $this->currency = $values['currency'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
