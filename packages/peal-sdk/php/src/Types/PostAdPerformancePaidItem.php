<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class PostAdPerformancePaidItem extends JsonSerializableType
{
    /**
     * @var AdAccount $account The ad account the ads are on.
     */
    #[JsonProperty('account')]
    public AdAccount $account;

    /**
     * @var int $ads How many of the account's ads promote the post.
     */
    #[JsonProperty('ads')]
    public int $ads;

    /**
     * @var PaidTotals $totals What those ads did, in the account's currency.
     */
    #[JsonProperty('totals')]
    public PaidTotals $totals;

    /**
     * @param array{
     *   account: AdAccount,
     *   ads: int,
     *   totals: PaidTotals,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'];
        $this->ads = $values['ads'];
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
