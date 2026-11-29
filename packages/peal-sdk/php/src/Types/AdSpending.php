<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An ad account with what its boosts made through Peal commit this month, against its monthly ceiling.
 */
class AdSpending extends JsonSerializableType
{
    /**
     * @var AdAccount $account The ad account.
     */
    #[JsonProperty('account')]
    public AdAccount $account;

    /**
     * @var int $committedThisMonth What the account's boosts made through Peal commit in the current calendar month of its time zone, in its currency's minor units. Above `monthlyCeiling` when the ceiling was lowered under running boosts.
     */
    #[JsonProperty('committedThisMonth')]
    public int $committedThisMonth;

    /**
     * @param array{
     *   account: AdAccount,
     *   committedThisMonth: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'];
        $this->committedThisMonth = $values['committedThisMonth'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
