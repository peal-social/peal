<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The channel cannot post now: it is turned off (`disabled`), or its account must be reconnected (`reconnect`).
 */
class ChannelCannotPostEncoded extends JsonSerializableType
{
    /**
     * @var value-of<ChannelCannotPostEncodedTag> $tag The kind of object, always `ChannelCannotPost`.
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
     * @var value-of<ChannelCannotPostEncodedReason> $reason `disabled`: the channel is turned off. `reconnect`: its account must be connected again.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<ChannelCannotPostEncodedTag>,
     *   reason: value-of<ChannelCannotPostEncodedReason>,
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
