<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The comment cannot be kept as it was sent. `problem` names what is wrong with it.
 */
class CommentInvalidEncoded extends JsonSerializableType
{
    /**
     * @var value-of<CommentInvalidEncodedTag> $tag The kind of object, always `CommentInvalid`.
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
     * @var value-of<CommentProblem> $problem What is wrong with the comment.
     */
    #[JsonProperty('problem')]
    public string $problem;

    /**
     * @param array{
     *   tag: value-of<CommentInvalidEncodedTag>,
     *   problem: value-of<CommentProblem>,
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
        $this->problem = $values['problem'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
