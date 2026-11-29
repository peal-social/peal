<?php

namespace Peal\Automations\Feeds\Requests;

use Peal\Core\Json\JsonSerializableType;

class ListFeedsRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor Where the page starts: the `nextCursor` of the page before. The first page when left out.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many feeds to answer, from 1 to 100. 50 when left out.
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
