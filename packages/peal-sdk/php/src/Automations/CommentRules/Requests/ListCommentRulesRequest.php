<?php

namespace Peal\Automations\CommentRules\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\CommentRuleStatus;

class ListCommentRulesRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for the next one. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many comment rules to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<CommentRuleStatus> $status Lists only the rules in this status.
     */
    public ?string $status;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   status?: ?value-of<CommentRuleStatus>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->status = $values['status'] ?? null;
    }
}
