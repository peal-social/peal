<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The subscription that buys the workspace its plan.
 */
class BillingSubscription extends JsonSerializableType
{
    /**
     * @var bool $cancelAtPeriodEnd Whether the subscription ends when the period paid for does.
     */
    #[JsonProperty('cancelAtPeriodEnd')]
    public bool $cancelAtPeriodEnd;

    /**
     * @var ?DateTime $currentPeriodEnd When the period paid for ends, in UTC (ISO 8601): the next payment, or the end.
     */
    #[JsonProperty('currentPeriodEnd'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $currentPeriodEnd;

    /**
     * @var ?DateTime $endsAt When the subscription ends once it is set to end, in UTC (ISO 8601): with the period paid for, or on the later day its cancellation asked for. Null while it renews.
     */
    #[JsonProperty('endsAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $endsAt;

    /**
     * @var value-of<BillingInterval> $interval How often it is paid for.
     */
    #[JsonProperty('interval')]
    public string $interval;

    /**
     * @var value-of<PaidPlan> $plan The plan it buys.
     */
    #[JsonProperty('plan')]
    public string $plan;

    /**
     * @var ?DateTime $startedAt When the contract started, in UTC (ISO 8601): the trial's first day for a trial.
     */
    #[JsonProperty('startedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $startedAt;

    /**
     * @var value-of<SubscriptionStatus> $status Where it stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var ?DateTime $trialEnd When its trial ends, in UTC (ISO 8601), for a subscription that started with one. Null otherwise.
     */
    #[JsonProperty('trialEnd'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $trialEnd;

    /**
     * @param array{
     *   cancelAtPeriodEnd: bool,
     *   interval: value-of<BillingInterval>,
     *   plan: value-of<PaidPlan>,
     *   status: value-of<SubscriptionStatus>,
     *   currentPeriodEnd?: ?DateTime,
     *   endsAt?: ?DateTime,
     *   startedAt?: ?DateTime,
     *   trialEnd?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->cancelAtPeriodEnd = $values['cancelAtPeriodEnd'];
        $this->currentPeriodEnd = $values['currentPeriodEnd'] ?? null;
        $this->endsAt = $values['endsAt'] ?? null;
        $this->interval = $values['interval'];
        $this->plan = $values['plan'];
        $this->startedAt = $values['startedAt'] ?? null;
        $this->status = $values['status'];
        $this->trialEnd = $values['trialEnd'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
