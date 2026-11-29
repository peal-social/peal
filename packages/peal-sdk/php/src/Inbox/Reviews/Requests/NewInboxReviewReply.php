<?php

namespace Peal\Inbox\Reviews\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewInboxReviewReply extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, new for each reply. Sent again within 24 hours with the same review and text, it answers the reply the first request made and sends no other.
     */
    public ?string $idempotencyKey;

    /**
     * @var string $text The reply, in plain text: 1 to 4096 characters without a NUL character, and 4096 UTF-8 bytes at most, as Google counts.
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
