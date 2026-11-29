<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * An API key as listed. Never the key itself, which is shown once.
 */
class ApiKey extends JsonSerializableType
{
    /**
     * @var DateTime $createdAt When the key was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?ApiKeyMaker $createdBy The member who made the key. Null for a key made before Peal recorded who made each key, or whose maker is no longer a member: a member's keys stop working once they leave the workspace.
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
     * @var array<value-of<Permission>> $permissions What the key may do.
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @var ?string $start The key's first characters, prefix included, to tell keys apart. Null when none were kept.
     */
    #[JsonProperty('start')]
    public ?string $start;

    /**
     * @param array{
     *   createdAt: DateTime,
     *   id: string,
     *   name: string,
     *   permissions: array<value-of<Permission>>,
     *   createdBy?: ?ApiKeyMaker,
     *   expiresAt?: ?DateTime,
     *   start?: ?string,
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
        $this->start = $values['start'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
