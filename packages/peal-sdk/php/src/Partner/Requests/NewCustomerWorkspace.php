<?php

namespace Peal\Partner\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewCustomerWorkspace extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, from 1 to 255 characters (a UUID), that makes the request safe to send again for 24 hours.
     */
    public ?string $idempotencyKey;

    /**
     * @var ?string $externalId The partner's own id for its customer, from 1 to 255 characters, unique among the partner's workspaces. None when left out.
     */
    #[JsonProperty('externalId')]
    public ?string $externalId;

    /**
     * @var string $name The workspace's name, from 1 to 120 characters.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @param array{
     *   name: string,
     *   idempotencyKey?: ?string,
     *   externalId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->externalId = $values['externalId'] ?? null;
        $this->name = $values['name'];
    }
}
