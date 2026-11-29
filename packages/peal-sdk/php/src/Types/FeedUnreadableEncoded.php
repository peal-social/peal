<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Peal read the address and could not take what it gave as a feed: `reason` says why. Nothing was kept.
 */
class FeedUnreadableEncoded extends JsonSerializableType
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
     * @var value-of<FeedUnreadableEncodedReason> $reason `unreachable`: the address gave no answer Peal could use. `notAFeed`: it gave something other than RSS 2.0, Atom 1.0 or JSON Feed 1.1. `tooLarge`: its body is larger than Peal reads.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   reason: value-of<FeedUnreadableEncodedReason>,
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
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
