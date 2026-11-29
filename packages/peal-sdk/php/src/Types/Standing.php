<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * Where a workspace stands against its plan. A plan that shrinks under a workspace (its trial ends, its subscription is cancelled or left unpaid) deletes nothing, so the workspace can hold more than the plan allows.
 */
class Standing extends JsonSerializableType
{
    /**
     * @var ?BillingAccount $account The billing account the workspace is on, whose workspaces count their channels together, on a server that bills. Left out on one that does not, and by older servers.
     */
    #[JsonProperty('account')]
    public ?BillingAccount $account;

    /**
     * @var ?DateTime $graceUntil Until when a workspace on the free tier that holds more accounts than it allows still schedules and publishes, in UTC (ISO 8601). It connects no more meanwhile, and must reduce or add a payment method by then; only the accounts it had connected before the grace started are graced. Null when no grace applies; older servers leave it out.
     */
    #[JsonProperty('graceUntil'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $graceUntil;

    /**
     * @var bool $mustReduce Whether the workspace must come back within its plan before anything else: it holds more channels or members than the plan allows, and schedules and publishes nothing until it does. Media over the plan only refuses uploads.
     */
    #[JsonProperty('mustReduce')]
    public bool $mustReduce;

    /**
     * @var array<Excess> $over What the workspace holds beyond its plan. Empty on a server that does not bill.
     */
    #[JsonProperty('over'), ArrayType([Excess::class])]
    public array $over;

    /**
     * @var ?value-of<Plan> $plan The workspace's plan. Null on a server that does not bill.
     */
    #[JsonProperty('plan')]
    public ?string $plan;

    /**
     * @var ?value-of<PaidPlan> $planWithRoom The plan that holds everything the workspace has, when it is over its own: `payAsYouGo`, with a payment method. Null within its plan, or when no plan holds that much.
     */
    #[JsonProperty('planWithRoom')]
    public ?string $planWithRoom;

    /**
     * @var int $scheduledPosts The posts scheduled to go out this month (UTC). While `mustReduce`, each fails when due, with `planLimit` as its reason, and can be posted again once the workspace is within its plan.
     */
    #[JsonProperty('scheduledPosts')]
    public int $scheduledPosts;

    /**
     * @param array{
     *   mustReduce: bool,
     *   over: array<Excess>,
     *   scheduledPosts: int,
     *   account?: ?BillingAccount,
     *   graceUntil?: ?DateTime,
     *   plan?: ?value-of<Plan>,
     *   planWithRoom?: ?value-of<PaidPlan>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->account = $values['account'] ?? null;
        $this->graceUntil = $values['graceUntil'] ?? null;
        $this->mustReduce = $values['mustReduce'];
        $this->over = $values['over'];
        $this->plan = $values['plan'] ?? null;
        $this->planWithRoom = $values['planWithRoom'] ?? null;
        $this->scheduledPosts = $values['scheduledPosts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
