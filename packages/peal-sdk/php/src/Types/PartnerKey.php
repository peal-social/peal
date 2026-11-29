<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A partner key as listed. Never the key itself, which is shown once.
 */
class PartnerKey extends JsonSerializableType
{
    /**
     * @var DateTime $createdAt When the key was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?ApiKeyMaker $createdBy The member of the home workspace who made the key. Null once they closed their account or are no longer a member: a partner key stops working once its maker leaves the home workspace or may no longer manage the partner account.
     */
    #[JsonProperty('createdBy')]
    public ?ApiKeyMaker $createdBy;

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
     * @var array<value-of<Permission>> $permissions What the key may do in each workspace the partner owns.
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @var array<value-of<PartnerScope>> $scopes What the key may do with those workspaces themselves.
     */
    #[JsonProperty('scopes'), ArrayType(['string'])]
    public array $scopes;

    /**
     * @var string $start The key's first characters, prefix included, to tell keys apart.
     */
    #[JsonProperty('start')]
    public string $start;

    /**
     * @param array{
     *   createdAt: DateTime,
     *   id: string,
     *   name: string,
     *   permissions: array<value-of<Permission>>,
     *   scopes: array<value-of<PartnerScope>>,
     *   start: string,
     *   createdBy?: ?ApiKeyMaker,
     *   expiresAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->createdAt = $values['createdAt'];
        $this->createdBy = $values['createdBy'] ?? null;
        $this->expiresAt = $values['expiresAt'] ?? null;
        $this->id = $values['id'];
        $this->name = $values['name'];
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
