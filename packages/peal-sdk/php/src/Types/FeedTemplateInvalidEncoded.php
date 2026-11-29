<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The template cannot write posts: it names a placeholder other than `{title}`, `{link}` and `{summary}`, is longer than 1000 characters, would write a post longer than 65,536 characters with each placeholder filled to the most an item gives (a title 300, a link 2048, a summary 280), or is empty. Nothing was saved.
 */
class FeedTemplateInvalidEncoded extends JsonSerializableType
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
     * @var ?string $placeholder The placeholder the template names that Peal does not know; present only for `unknownPlaceholder`.
     */
    #[JsonProperty('placeholder')]
    public ?string $placeholder;

    /**
     * @var value-of<FeedTemplateInvalidEncodedReason> $reason `empty`: the template says nothing. `tooLong`: it is longer than allowed, or could write a post longer than one holds. `unknownPlaceholder`: it names a placeholder other than `{title}`, `{link}` and `{summary}`.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   reason: value-of<FeedTemplateInvalidEncodedReason>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   placeholder?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->placeholder = $values['placeholder'] ?? null;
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
