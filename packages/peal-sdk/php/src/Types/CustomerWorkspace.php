<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A workspace a partner owns: one of its customers.
 */
class CustomerWorkspace extends JsonSerializableType
{
    /**
     * @var int $channels How many channels are connected in the workspace.
     */
    #[JsonProperty('channels')]
    public int $channels;

    /**
     * @var DateTime $createdAt When the workspace was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?string $externalId The partner's own id for its customer. Null when it gave none.
     */
    #[JsonProperty('externalId')]
    public ?string $externalId;

    /**
     * @var string $id The workspace's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The workspace's name.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @param array{
     *   channels: int,
     *   createdAt: DateTime,
     *   id: string,
     *   name: string,
     *   externalId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'];
        $this->createdAt = $values['createdAt'];
        $this->externalId = $values['externalId'] ?? null;
        $this->id = $values['id'];
        $this->name = $values['name'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
