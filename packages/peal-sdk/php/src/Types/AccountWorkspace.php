<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * Another workspace of the same billing account.
 */
class AccountWorkspace extends JsonSerializableType
{
    /**
     * @var string $name The workspace's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var string $workspaceId The workspace's id.
     */
    #[JsonProperty('workspaceId')]
    public string $workspaceId;

    /**
     * @param array{
     *   name: string,
     *   workspaceId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->name = $values['name'];
        $this->workspaceId = $values['workspaceId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
