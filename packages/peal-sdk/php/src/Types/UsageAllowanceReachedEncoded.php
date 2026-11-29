<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The workspace's billing account used the `allowed` units of `meter` it may use this calendar month (UTC), and used `used`: nothing was counted, nor done. `reason` says the way out: `paymentMethodRequired`, an owner or an admin adds a payment method on the billing page (`billingUrl`), after which what passes the allowance is billed at the rate card's price (the writing assistant on the server's models needs one from the first request); `ceilingReached`, they raise the account's monthly ceiling there; `spendCapReached`, no invoice of the account was paid yet, and what its meters billed since its subscription began would pass the cap until one is, whatever the ceilings: it lifts once the first invoice is paid; `planAllowance`, the workspace's legacy plan includes no more, and moving to per-account pricing there bills what passes it; `paymentFailed`, the subscription's last payment failed: once it goes through (the payment method is updated in the billing page's portal), what passes the allowance is billed again; `notEnabled`, the meter is off for the account. Otherwise it waits for `resetsAt`, the first of next month. Reading, analytics and publishing go on.
 */
class UsageAllowanceReachedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<UsageAllowanceReachedEncodedTag> $tag The kind of object, always `UsageAllowanceReached`.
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
     * @var int $allowed How many units of the meter the account may use this month.
     */
    #[JsonProperty('allowed')]
    public int $allowed;

    /**
     * @var string $billingUrl The billing page of the workspace that bills the account, where an owner or an admin adds a payment method or raises a ceiling.
     */
    #[JsonProperty('billingUrl')]
    public string $billingUrl;

    /**
     * @var value-of<Meter> $meter The meter that refused.
     */
    #[JsonProperty('meter')]
    public string $meter;

    /**
     * @var value-of<AllowanceReason> $reason Why the meter refused, which says the way out.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @var DateTime $resetsAt When the meter counts from zero again: the first of next month, at 00:00 UTC (ISO 8601).
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @var int $used How many units of the meter the account used this month.
     */
    #[JsonProperty('used')]
    public int $used;

    /**
     * @param array{
     *   tag: value-of<UsageAllowanceReachedEncodedTag>,
     *   allowed: int,
     *   billingUrl: string,
     *   meter: value-of<Meter>,
     *   reason: value-of<AllowanceReason>,
     *   resetsAt: DateTime,
     *   used: int,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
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
        $this->meter = $values['meter'];
        $this->reason = $values['reason'];
        $this->resetsAt = $values['resetsAt'];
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
