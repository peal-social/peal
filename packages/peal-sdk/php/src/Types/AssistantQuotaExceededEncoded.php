<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The workspace used every assistant request it has today. Try again after `resetsAt`, or, on a server that bills, move to `planWithRoom`, which allows more, on the billing page (`billingUrl`).
 */
class AssistantQuotaExceededEncoded extends JsonSerializableType
{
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
     * @var ?string $billingUrl The workspace's billing page in the web app; null on a server that does not bill, where the operator sets the allowance.
     */
    #[JsonProperty('billingUrl')]
    public ?string $billingUrl;

    /**
     * @var int $dailyLimit How many assistant requests the workspace may send each day.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var ?value-of<Plan> $plan The plan the workspace is on; null on a server that does not bill.
     */
    #[JsonProperty('plan')]
    public ?string $plan;

    /**
     * @var ?value-of<PaidPlan> $planWithRoom The smallest larger plan that allows more requests a day; null on the largest plan and on a server that does not bill.
     */
    #[JsonProperty('planWithRoom')]
    public ?string $planWithRoom;

    /**
     * @var DateTime $resetsAt When the workspace's requests count from zero again, at midnight UTC (ISO 8601).
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @param array{
     *   dailyLimit: int,
     *   resetsAt: DateTime,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   billingUrl?: ?string,
     *   plan?: ?value-of<Plan>,
     *   planWithRoom?: ?value-of<PaidPlan>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->billingUrl = $values['billingUrl'] ?? null;
        $this->dailyLimit = $values['dailyLimit'];
        $this->plan = $values['plan'] ?? null;
        $this->planWithRoom = $values['planWithRoom'] ?? null;
        $this->resetsAt = $values['resetsAt'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
