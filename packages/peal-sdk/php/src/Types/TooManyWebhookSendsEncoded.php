<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The workspace's members sent `allowed` test events and deliveries again within an hour, the most it may, or the call would send more than are left (a call to send many again is taken whole or not at all): nothing was sent. Try again in `retryAfterSeconds` seconds.
 */
class TooManyWebhookSendsEncoded extends JsonSerializableType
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
     * @var int $allowed How many a workspace may send by hand in an hour, of the kind asked for: test events and single deliveries sent again, or deliveries sent again many at a time.
     */
    #[JsonProperty('allowed')]
    public int $allowed;

    /**
     * @var int $retryAfterSeconds How many seconds until the hour ends, as the `Retry-After` header says.
     */
    #[JsonProperty('retryAfterSeconds')]
    public int $retryAfterSeconds;

    /**
     * @param array{
     *   allowed: int,
     *   retryAfterSeconds: int,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->allowed = $values['allowed'];
        $this->retryAfterSeconds = $values['retryAfterSeconds'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
