<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewInboxMessage extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, new for each message. Sent again within 24 hours with the same conversation and text, it answers what the first request made and makes nothing more.
     */
    public ?string $idempotencyKey;

    /**
     * @var string $text The message, in plain text: 1 to 5000 characters without a NUL character, and no longer than the platform takes.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   text: string,
     *   idempotencyKey?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->text = $values['text'];
    }
}
