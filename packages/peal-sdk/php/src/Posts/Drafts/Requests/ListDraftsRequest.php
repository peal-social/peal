<?php

namespace Peal\Posts\Drafts\Requests;

use Peal\Core\Json\JsonSerializableType;

class ListDraftsRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor Where the page starts: the `nextCursor` of the page before. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many drafts to answer, from 1 to 50. 20 when left out.
     */
    public ?string $limit;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
    }
}
