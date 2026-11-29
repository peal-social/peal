<?php

namespace Peal\Partner\Account\Requests;

use Peal\Core\Json\JsonSerializableType;

class OverviewAccountRequest extends JsonSerializableType
{
    /**
     * @var ?string $before The `next` of the page before, as it was answered, for the next page. The first page when left out.
     */
    public ?string $before;

    /**
     * @var ?string $limit How many workspaces to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @param array{
     *   before?: ?string,
     *   limit?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->before = $values['before'] ?? null;
        $this->limit = $values['limit'] ?? null;
    }
}
