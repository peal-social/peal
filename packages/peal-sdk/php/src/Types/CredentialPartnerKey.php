<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

class CredentialPartnerKey extends JsonSerializableType
{
    /**
     * @var ?DateTime $expiresAt When the key stops working, in UTC (ISO 8601). Null for a key that works until it is revoked.
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $expiresAt;

    /**
     * @var string $id The key's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The key's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var CredentialPartner $partner The partner account the key belongs to.
     */
    #[JsonProperty('partner')]
    public CredentialPartner $partner;

    /**
     * @var array<value-of<Permission>> $permissions What the key may do in each workspace its partner owns.
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @var array<value-of<PartnerScope>> $scopes What the key may do over the partner's workspaces.
     */
    #[JsonProperty('scopes'), ArrayType(['string'])]
    public array $scopes;

    /**
     * @var string $start The key's first characters, to tell keys apart.
     */
    #[JsonProperty('start')]
    public string $start;

    /**
     * @param array{
     *   id: string,
     *   name: string,
     *   partner: CredentialPartner,
     *   permissions: array<value-of<Permission>>,
     *   scopes: array<value-of<PartnerScope>>,
     *   start: string,
     *   expiresAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresAt = $values['expiresAt'] ?? null;
        $this->id = $values['id'];
        $this->name = $values['name'];
        $this->partner = $values['partner'];
        $this->permissions = $values['permissions'];
        $this->scopes = $values['scopes'];
        $this->start = $values['start'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
