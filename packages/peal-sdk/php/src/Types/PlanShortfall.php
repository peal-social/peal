<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The limit of the workspace's plan a post would pass, as PlanLimitReached tells it.
 */
class PlanShortfall extends JsonSerializableType
{
    /**
     * @var int $allowed How many of `limit` the plan allows, across every workspace of its billing account.
     */
    #[JsonProperty('allowed')]
    public int $allowed;

    /**
     * @var string $billingUrl The workspace's billing page in the web app, where an owner or an admin orders a plan.
     */
    #[JsonProperty('billingUrl')]
    public string $billingUrl;

    /**
     * @var value-of<PlanLimit> $limit The limit the post would pass.
     */
    #[JsonProperty('limit')]
    public string $limit;

    /**
     * @var value-of<Plan> $plan The workspace's plan.
     */
    #[JsonProperty('plan')]
    public string $plan;

    /**
     * @var ?value-of<PaidPlan> $planWithRoom The plan with room for the post: `payAsYouGo` when a payment method gives room. Null when no plan holds that much.
     */
    #[JsonProperty('planWithRoom')]
    public ?string $planWithRoom;

    /**
     * @var int $used How many the workspace holds now, counted as the limit counts them.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   allowed: int,
     *   billingUrl: string,
     *   limit: value-of<PlanLimit>,
     *   plan: value-of<Plan>,
     *   used: int,
     *   planWithRoom?: ?value-of<PaidPlan>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowed = $values['allowed'];
        $this->billingUrl = $values['billingUrl'];
        $this->limit = $values['limit'];
        $this->plan = $values['plan'];
        $this->planWithRoom = $values['planWithRoom'] ?? null;
        $this->used = $values['used'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
