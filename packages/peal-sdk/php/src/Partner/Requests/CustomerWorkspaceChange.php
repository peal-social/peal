<?php

namespace Peal\Partner\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class CustomerWorkspaceChange extends JsonSerializableType
{
    /**
     * @var ?string $externalId The partner's own id for its customer, from 1 to 255 characters, unique among the partner's workspaces. Null removes it.
     */
    #[JsonProperty('externalId')]
    public ?string $externalId;

    /**
     * @var ?string $name The workspace's name, from 1 to 120 characters.
     */
    #[JsonProperty('name')]
    public ?string $name;

    /**
     * @param array{
     *   externalId?: ?string,
     *   name?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->externalId = $values['externalId'] ?? null;
        $this->name = $values['name'] ?? null;
    }
}
