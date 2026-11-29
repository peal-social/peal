<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The text is blank, or longer than the assistant takes (`maxLength`).
 */
class AssistantInputRejectedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<AssistantInputRejectedEncodedTag> $tag The kind of object, always `AssistantInputRejected`.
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
     * @var int $maxLength The longest text the assistant takes, in UTF-16 code units.
     */
    #[JsonProperty('maxLength')]
    public int $maxLength;

    /**
     * @var value-of<AssistantInputRejectedEncodedReason> $reason `empty`: the text is blank. `tooLong`: it is longer than `maxLength`.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<AssistantInputRejectedEncodedTag>,
     *   maxLength: int,
     *   reason: value-of<AssistantInputRejectedEncodedReason>,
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
        $this->maxLength = $values['maxLength'];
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
