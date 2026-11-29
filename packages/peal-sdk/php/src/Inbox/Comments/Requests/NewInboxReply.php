<?php

namespace Peal\Inbox\Comments\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewInboxReply extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, new for each reply. Sent again within 24 hours with the same comment and text, it answers what the first request made and makes nothing more.
     */
    public ?string $idempotencyKey;

    /**
     * @var string $text The reply, in plain text: 1 to 5000 characters, and no longer than the platform takes.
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
