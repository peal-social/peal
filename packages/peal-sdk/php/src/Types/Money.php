<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An amount of money, in the currency's smallest unit (cents).
 */
class Money extends JsonSerializableType
{
    /**
     * @var int $amount The amount, in the currency's smallest unit (cents).
     */
    #[JsonProperty('amount')]
    public int $amount;

    /**
     * @var string $currency The currency, as an ISO 4217 code (`usd`).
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
