<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The reply says nothing, or is longer than its platform takes, counted as the platform counts. Nothing was sent.
 */
class ReplyInvalidEncoded extends JsonSerializableType
{
    /**
     * @var value-of<ReplyInvalidEncodedTag> $tag The kind of object, always `ReplyInvalid`.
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
     * @var ?int $length How long the text that would go out is, in `unit`; null for `empty`.
     */
    #[JsonProperty('length')]
    public ?int $length;

    /**
     * @var ?int $maximum The most the platform takes, in `unit`; null for `empty`.
     */
    #[JsonProperty('maximum')]
    public ?int $maximum;

    /**
     * @var value-of<ReplyInvalidEncodedReason> $reason `empty`: the reply says nothing. `tooLong`: it is longer than `maximum`.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @var ?string $unit How the platform counts length, such as characters, graphemes or bytes; null for `empty`.
     */
    #[JsonProperty('unit')]
    public ?string $unit;

    /**
     * @param array{
     *   tag: value-of<ReplyInvalidEncodedTag>,
     *   reason: value-of<ReplyInvalidEncodedReason>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   length?: ?int,
     *   maximum?: ?int,
     *   unit?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->length = $values['length'] ?? null;
        $this->maximum = $values['maximum'] ?? null;
        $this->reason = $values['reason'];
        $this->unit = $values['unit'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
