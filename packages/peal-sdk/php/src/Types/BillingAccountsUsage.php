<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The connected accounts of a workspace's billing account this calendar month (UTC), which per-account pricing bills: each day counts the most accounts connected at once across the account's workspaces, for days 1 to 30 (the 31st is free), and the month's account-days go through the rate card's ladder.
 */
class BillingAccountsUsage extends JsonSerializableType
{
    /**
     * @var ?int $accountDays The month's account-days so far, today's included. Null on a server that does not bill, which counts none.
     */
    #[JsonProperty('accountDays')]
    public ?int $accountDays;

    /**
     * @var int $connected The accounts this workspace connected itself.
     */
    #[JsonProperty('connected')]
    public int $connected;

    /**
     * @var ?Money $estimate What the month's account-days cost so far, by the rate card's ladder, in US dollar cents excluding tax. Null on a server that does not bill.
     */
    #[JsonProperty('estimate')]
    public ?Money $estimate;

    /**
     * @var ?Money $nextAccount What one more account would cost a month, at the band it falls in, in US dollar cents excluding tax. Null on a server that does not bill.
     */
    #[JsonProperty('nextAccount')]
    public ?Money $nextAccount;

    /**
     * @var int $pooled The accounts connected across the billing account's workspaces.
     */
    #[JsonProperty('pooled')]
    public int $pooled;

    /**
     * @param array{
     *   connected: int,
     *   pooled: int,
     *   accountDays?: ?int,
     *   estimate?: ?Money,
     *   nextAccount?: ?Money,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->accountDays = $values['accountDays'] ?? null;
        $this->connected = $values['connected'];
        $this->estimate = $values['estimate'] ?? null;
        $this->nextAccount = $values['nextAccount'] ?? null;
        $this->pooled = $values['pooled'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
