<?php

namespace Peal\Workspace\ApiKeys\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\Permission;
use Peal\Core\Types\ArrayType;

class NewApiKey extends JsonSerializableType
{
    /**
     * @var ?int $expiresInDays How many days until the key stops working, from 1 to 365. Left out, it works until it is revoked.
     */
    #[JsonProperty('expiresInDays')]
    public ?int $expiresInDays;

    /**
     * @var string $name The key's name, from 1 to 32 characters.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<value-of<Permission>> $permissions What the key may do: one permission at least, and at most what the member creating it may do.
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @param array{
     *   name: string,
     *   permissions: array<value-of<Permission>>,
     *   expiresInDays?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresInDays = $values['expiresInDays'] ?? null;
        $this->name = $values['name'];
        $this->permissions = $values['permissions'];
    }
}
