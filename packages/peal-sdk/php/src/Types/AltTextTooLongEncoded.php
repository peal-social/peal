<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The media's description (its alt text) is longer than Peal keeps: `maxLength` says how long it may be. Nothing was saved.
 */
class AltTextTooLongEncoded extends JsonSerializableType
{
    /**
     * @var value-of<AltTextTooLongEncodedTag> $tag The kind of object, always `AltTextTooLong`.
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
     * @var int $maxLength The longest description Peal keeps, in UTF-16 code units, once spaces at either end are trimmed.
     */
    #[JsonProperty('maxLength')]
    public int $maxLength;

    /**
     * @param array{
     *   tag: value-of<AltTextTooLongEncodedTag>,
     *   maxLength: int,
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
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
