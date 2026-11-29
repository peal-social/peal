<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The CSV file cannot be read as posts, and nothing was made: `problem` says why, and `column` which column when it is about one.
 */
class ImportUnreadableEncoded extends JsonSerializableType
{
    /**
     * @var value-of<ImportUnreadableEncodedTag> $tag The kind of object, always `ImportUnreadable`.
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
     * @var ?string $column The column the problem is about, as the file names it; null when it is about no column.
     */
    #[JsonProperty('column')]
    public ?string $column;

    /**
     * @var value-of<ImportProblem> $problem Why the file cannot be read.
     */
    #[JsonProperty('problem')]
    public string $problem;

    /**
     * @param array{
     *   tag: value-of<ImportUnreadableEncodedTag>,
     *   problem: value-of<ImportProblem>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   column?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->column = $values['column'] ?? null;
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
