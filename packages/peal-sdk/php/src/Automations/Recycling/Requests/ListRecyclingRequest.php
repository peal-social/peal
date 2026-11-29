<?php

namespace Peal\Automations\Recycling\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\RecyclingStatus;

class ListRecyclingRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor Where the page starts: the `nextCursor` of the page before. The first page when left out.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many rules to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<RecyclingStatus> $status Where a recycling rule is. `active`: it makes posts. `paused`: it makes none until it is set going again. `ended`: it makes no more, and `endedReason` says why.
     */
    public ?string $status;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   status?: ?value-of<RecyclingStatus>,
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
