<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A workspace's billing. On a server that bills, a workspace is on the free tier (`free`, no payment method) or on per-account pricing (`payAsYouGo`: each account past the free ones and each use past its allowance billed monthly at the rate card's prices); a subscription to a plan priced by tiers of channels keeps its plan until it ends. A workspace whose billing account another of its workspaces bills shares that account's plan and reads its pool and limits, but none of its money or contract. `account.billingWorkspaceId` names the workspace that bills.
 */
class Billing extends JsonSerializableType
{
    /**
     * @var ?BillingAccount $account The billing account the workspace is on, on a server that does not bill too. Older servers leave it out.
     */
    #[JsonProperty('account')]
    public ?BillingAccount $account;

    /**
     * @var BillingAccountsUsage $accounts The billing account's connected accounts this month, and their cost.
     */
    #[JsonProperty('accounts')]
    public BillingAccountsUsage $accounts;

    /**
     * @var PlanAllowances $allowances What the plan allows the billing account. Every allowance is null on a server that does not bill.
     */
    #[JsonProperty('allowances')]
    public PlanAllowances $allowances;

    /**
     * @var string $currency The currency of the prices of the plans priced by tiers of channels. Per-account pricing is in US dollars.
     */
    #[JsonProperty('currency')]
    public string $currency;

    /**
     * @var bool $enabled Whether the server bills. When false, nothing is limited.
     */
    #[JsonProperty('enabled')]
    public bool $enabled;

    /**
     * @var ?Money $estimate What the month so far costs, excluding tax, from the server's own counts and the rate card (the connected accounts and the meters). The invoice is the one that counts. Null on a server that does not bill, and for a workspace that does not bill its account.
     */
    #[JsonProperty('estimate')]
    public ?Money $estimate;

    /**
     * @var ?array<BillingMeter> $meters The billing account's meters this month, on a server that bills. Null elsewhere, where nothing is metered.
     */
    #[JsonProperty('meters'), ArrayType([BillingMeter::class])]
    public ?array $meters;

    /**
     * @var ?bool $paymentFailed Whether the last payment of the billing account's per-account subscription failed: past due while Stripe retries (it still entitles), or unpaid once Stripe gave up (it no longer entitles). The payment method is updated in the customer portal. Told to the workspace that bills the account only, false elsewhere; older servers leave it out.
     */
    #[JsonProperty('paymentFailed')]
    public ?bool $paymentFailed;

    /**
     * @var bool $paymentMethod Whether the billing account pays with a payment method: its per-account subscription is active or past due.
     */
    #[JsonProperty('paymentMethod')]
    public bool $paymentMethod;

    /**
     * @var ?value-of<Plan> $plan The workspace's plan. Null on a server that does not bill.
     */
    #[JsonProperty('plan')]
    public ?string $plan;

    /**
     * @var array<PlanOffer> $plans The plans a workspace can be on, from the smallest, with what each allows the billing account. Empty on a server that does not bill.
     */
    #[JsonProperty('plans'), ArrayType([PlanOffer::class])]
    public array $plans;

    /**
     * @var ?RateCard $rateCard Per-account pricing's rates. Null on a server that does not bill.
     */
    #[JsonProperty('rateCard')]
    public ?RateCard $rateCard;

    /**
     * @var ?BillingSubscription $subscription The subscription that buys the workspace its plan. Null without one, on a server that does not bill, and for a workspace that does not bill its account.
     */
    #[JsonProperty('subscription')]
    public ?BillingSubscription $subscription;

    /**
     * @var ?TrialOffer $trial The trial the workspace could start. Null on a server that does not bill.
     */
    #[JsonProperty('trial')]
    public ?TrialOffer $trial;

    /**
     * @var ?Money $upcomingInvoice What the payment provider's next invoice of the subscription takes, tax included, when it can say. Null otherwise.
     */
    #[JsonProperty('upcomingInvoice')]
    public ?Money $upcomingInvoice;

    /**
     * @var Usage $usage How much of each limit the workspace uses now.
     */
    #[JsonProperty('usage')]
    public Usage $usage;

    /**
     * @var int $vatRate The VAT rate, in percent, that prices are shown with first.
     */
    #[JsonProperty('vatRate')]
    public int $vatRate;

    /**
     * @var ?DateTime $withdrawableUntil Until when a consumer may withdraw from the subscription, in UTC (ISO 8601). Null otherwise.
     */
    #[JsonProperty('withdrawableUntil'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $withdrawableUntil;

    /**
     * @var ?XUsage $x The workspace's use of X's API, passed through at X's rates. Null on a server that does not bill, where X's reads are the operator's switch. Older servers leave it out.
     */
    #[JsonProperty('x')]
    public ?XUsage $x;

    /**
     * @param array{
     *   accounts: BillingAccountsUsage,
     *   allowances: PlanAllowances,
     *   currency: string,
     *   enabled: bool,
     *   paymentMethod: bool,
     *   plans: array<PlanOffer>,
     *   usage: Usage,
     *   vatRate: int,
     *   account?: ?BillingAccount,
     *   estimate?: ?Money,
     *   meters?: ?array<BillingMeter>,
     *   paymentFailed?: ?bool,
     *   plan?: ?value-of<Plan>,
     *   rateCard?: ?RateCard,
     *   subscription?: ?BillingSubscription,
     *   trial?: ?TrialOffer,
     *   upcomingInvoice?: ?Money,
     *   withdrawableUntil?: ?DateTime,
     *   x?: ?XUsage,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'] ?? null;
        $this->accounts = $values['accounts'];
        $this->allowances = $values['allowances'];
        $this->currency = $values['currency'];
        $this->enabled = $values['enabled'];
        $this->estimate = $values['estimate'] ?? null;
        $this->meters = $values['meters'] ?? null;
        $this->paymentFailed = $values['paymentFailed'] ?? null;
        $this->paymentMethod = $values['paymentMethod'];
        $this->plan = $values['plan'] ?? null;
        $this->plans = $values['plans'];
        $this->rateCard = $values['rateCard'] ?? null;
        $this->subscription = $values['subscription'] ?? null;
        $this->trial = $values['trial'] ?? null;
        $this->upcomingInvoice = $values['upcomingInvoice'] ?? null;
        $this->usage = $values['usage'];
        $this->vatRate = $values['vatRate'];
        $this->withdrawableUntil = $values['withdrawableUntil'] ?? null;
        $this->x = $values['x'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
