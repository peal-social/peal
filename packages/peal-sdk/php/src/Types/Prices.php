<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What is priced in one currency: the account ladder and each meter.
 */
class Prices extends JsonSerializableType
{
    /**
     * @var PricesAccounts $accounts The graduated ladder of connected accounts, from a billing account's first.
     */
    #[JsonProperty('accounts')]
    public PricesAccounts $accounts;

    /**
     * @var PricesMeters $meters The price of each unit past a meter's allowance.
     */
    #[JsonProperty('meters')]
    public PricesMeters $meters;

    /**
     * @param array{
     *   accounts: PricesAccounts,
     *   meters: PricesMeters,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accounts = $values['accounts'];
        $this->meters = $values['meters'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
