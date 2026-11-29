<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * This credential sent more than `limit` requests in `windowSeconds` seconds: nothing was done. Wait `retryAfterSeconds` seconds, as the `Retry-After` header says, then send the request again. Every answer to a key or a token carries the `RateLimit-Policy` and `RateLimit` headers, which say how many requests are left. `policy` says which limit applied: on a server that bills, a billing account without a payment method sends fewer (`free`), and `withPaymentMethod` is what a payment method gives.
 */
class TooManyRequestsEncoded extends JsonSerializableType
{
    /**
     * @var value-of<TooManyRequestsEncodedTag> $tag The kind of object, always `TooManyRequests`.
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
     * @var int $limit How many requests the credential may send in a window.
     */
    #[JsonProperty('limit')]
    public int $limit;

    /**
     * @var ?value-of<TooManyRequestsEncodedPolicy> $policy The policy that set `limit`, as `RateLimit-Policy` names it: `default`, the server's setting; `free`, a billing account without a payment method, on a server that bills; `override`, a limit Peal set for the workspace on request. Absent from older servers.
     */
    #[JsonProperty('policy')]
    public ?string $policy;

    /**
     * @var int $retryAfterSeconds How many seconds until the window ends, as the `Retry-After` header says.
     */
    #[JsonProperty('retryAfterSeconds')]
    public int $retryAfterSeconds;

    /**
     * @var int $windowSeconds How long a window lasts, in seconds.
     */
    #[JsonProperty('windowSeconds')]
    public int $windowSeconds;

    /**
     * @var ?int $withPaymentMethod On the `free` policy, the limit the credential gets once the billing account has a payment method.
     */
    #[JsonProperty('withPaymentMethod')]
    public ?int $withPaymentMethod;

    /**
     * @param array{
     *   tag: value-of<TooManyRequestsEncodedTag>,
     *   limit: int,
     *   retryAfterSeconds: int,
     *   windowSeconds: int,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   policy?: ?value-of<TooManyRequestsEncodedPolicy>,
     *   withPaymentMethod?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->limit = $values['limit'];
        $this->policy = $values['policy'] ?? null;
        $this->retryAfterSeconds = $values['retryAfterSeconds'];
        $this->windowSeconds = $values['windowSeconds'];
        $this->withPaymentMethod = $values['withPaymentMethod'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
