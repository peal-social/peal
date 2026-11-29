<?php

namespace Peal\Workspace\Activity\Requests;

use Peal\Core\Json\JsonSerializableType;

class ListActivityRequest extends JsonSerializableType
{
    /**
     * @var ?string $actor Only what one member (their user id) or one API key (its id) asked for.
     */
    public ?string $actor;

    /**
     * @var ?string $cursor The `nextCursor` of the page before, for the next page. The first page when left out.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many events to answer, from 1 to 100. 30 when left out.
     */
    public ?string $limit;

    /**
     * @var ?string $operation Only the events of this operation, as `operation` names it (`posts.schedule`).
     */
    public ?string $operation;

    /**
     * @param array{
     *   actor?: ?string,
     *   cursor?: ?string,
     *   limit?: ?string,
     *   operation?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->actor = $values['actor'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->operation = $values['operation'] ?? null;
    }
}
