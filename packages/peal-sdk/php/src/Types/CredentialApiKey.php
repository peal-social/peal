<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

class CredentialApiKey extends JsonSerializableType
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
     * @var array<value-of<Permission>> $permissions What the key may do in its workspace.
     */
    #[JsonProperty('permissions'), ArrayType(['string'])]
    public array $permissions;

    /**
     * @var ?string $start The key's first characters, to tell keys apart. Null when none were kept.
     */
    #[JsonProperty('start')]
    public ?string $start;

    /**
     * @var CredentialWorkspace $workspace The workspace the key belongs to.
     */
    #[JsonProperty('workspace')]
    public CredentialWorkspace $workspace;

    /**
     * @param array{
     *   id: string,
     *   name: string,
     *   permissions: array<value-of<Permission>>,
     *   workspace: CredentialWorkspace,
     *   expiresAt?: ?DateTime,
     *   start?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresAt = $values['expiresAt'] ?? null;
        $this->id = $values['id'];
        $this->name = $values['name'];
        $this->permissions = $values['permissions'];
        $this->start = $values['start'] ?? null;
        $this->workspace = $values['workspace'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
