<?php

namespace Peal\Partner\Account\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\Permission;
use Peal\Core\Types\ArrayType;
use Peal\Types\PartnerScope;

class NewPartnerKey extends JsonSerializableType
{
    /**
     * @var ?int $expiresInDays How many days until the key stops working, from 1 to 365. Left out, it works until it is revoked.
     */
    #[JsonProperty('expiresInDays')]
    public ?int $expiresInDays;

    /**
     * @var string $name The key's name, from 1 to 80 characters.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<value-of<Permission>> $permissions What the key may do in each workspace the partner owns. Members, invitations, API keys and billing changes are refused (422).
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @var array<value-of<PartnerScope>> $scopes What the key may do with those workspaces themselves.
     */
    #[JsonProperty('scopes'), ArrayType(['string'])]
    public array $scopes;

    /**
     * @param array{
     *   name: string,
     *   permissions: array<value-of<Permission>>,
     *   scopes: array<value-of<PartnerScope>>,
     *   expiresInDays?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresInDays = $values['expiresInDays'] ?? null;
        $this->name = $values['name'];
        $this->permissions = $values['permissions'];
        $this->scopes = $values['scopes'];
    }
}
