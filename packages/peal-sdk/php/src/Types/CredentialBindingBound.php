<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class CredentialBindingBound extends JsonSerializableType
{
    /**
     * @var string $id The id of the workspace the token is bound to.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The workspace's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<value-of<Permission>> $permissions What the token may do there: the member's role, less what the scopes leave out.
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @var ?value-of<OverviewRefusal> $refused Why the workspace refuses the person, who may then do nothing there. Null when it does not.
     */
    #[JsonProperty('refused')]
    public ?string $refused;

    /**
     * @param array{
     *   id: string,
     *   name: string,
     *   permissions: array<value-of<Permission>>,
     *   refused?: ?value-of<OverviewRefusal>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'];
        $this->name = $values['name'];
        $this->permissions = $values['permissions'];
        $this->refused = $values['refused'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
