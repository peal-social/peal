<?php

namespace Peal\Partner\Account\Requests;

use Peal\Core\Json\JsonSerializableType;

class ListWorkspacesAccountRequest extends JsonSerializableType
{
    /**
     * @var ?string $before The `next` of the page before, as it was answered, for the next page. The first page when left out.
     */
    public ?string $before;

    /**
     * @var ?string $externalId Only the workspace with this external id, exactly.
     */
    public ?string $externalId;

    /**
     * @var ?string $limit How many workspaces to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?string $name Only the workspaces whose name holds this text, whatever its case.
     */
    public ?string $name;

    /**
     * @param array{
     *   before?: ?string,
     *   externalId?: ?string,
     *   limit?: ?string,
     *   name?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->before = $values['before'] ?? null;
        $this->externalId = $values['externalId'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->name = $values['name'] ?? null;
    }
}
