<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The workspace's plan (`plan`) allows `allowed` of `limit`, across every workspace of its billing account, and holds `used`: nothing was changed. `planWithRoom` is `payAsYouGo` when a payment method gives room (as for a third connected account on the free tier), which an owner or an admin adds by ordering on the billing page (`billingUrl`); it is null when no plan holds that much. Removing some makes room too. A workspace holding more than its plan allows, as after a subscription ended, adds nothing until it is back within it.
 */
class PlanLimitReachedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<PlanLimitReachedEncodedTag> $tag The kind of object, always `PlanLimitReached`.
     */
    #[JsonProperty('_tag')]
    public string $tag;

    /**
     * @var ?string $code The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $message One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
     */
    #[JsonProperty('message')]
    public ?string $message;

    /**
     * @var ?string $requestId The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var int $allowed How many of `limit` the plan allows; a count of bytes for `mediaStorage`.
     */
    #[JsonProperty('allowed')]
    public int $allowed;

    /**
     * @var string $billingUrl The workspace's billing page in the web app, where an owner or an admin orders a plan.
     */
    #[JsonProperty('billingUrl')]
    public string $billingUrl;

    /**
     * @var value-of<PlanLimit> $limit What the plan allows no more of.
     */
    #[JsonProperty('limit')]
    public string $limit;

    /**
     * @var value-of<Plan> $plan The plan the workspace is on.
     */
    #[JsonProperty('plan')]
    public string $plan;

    /**
     * @var ?value-of<PaidPlan> $planWithRoom The plan with room for what was refused: `payAsYouGo` when a payment method gives room; null when no plan holds that much.
     */
    #[JsonProperty('planWithRoom')]
    public ?string $planWithRoom;

    /**
     * @var int $used How many the workspace holds now, counted as the limit counts them: more than `allowed` after a move to a smaller plan.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   tag: value-of<PlanLimitReachedEncodedTag>,
     *   allowed: int,
     *   billingUrl: string,
     *   limit: value-of<PlanLimit>,
     *   plan: value-of<Plan>,
     *   used: int,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   planWithRoom?: ?value-of<PaidPlan>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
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
