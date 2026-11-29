<?php

namespace Peal\Partner\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ChannelMove extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, from 1 to 255 characters (a UUID), that makes the request safe to send again for 24 hours.
     */
    public ?string $idempotencyKey;

    /**
     * @var string $toWorkspaceId The id of the workspace the channel goes to, which the partner owns.
     */
    #[JsonProperty('toWorkspaceId')]
    public string $toWorkspaceId;

    /**
     * @param array{
     *   toWorkspaceId: string,
     *   idempotencyKey?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->toWorkspaceId = $values['toWorkspaceId'];
    }
}
