<?php

namespace Peal\Inbox\Messages\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewInboxPrivateReply extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, new for each private reply. Sent again within 24 hours with the same comment and text, it answers what the first request made and makes nothing more.
     */
    public ?string $idempotencyKey;

    /**
     * @var string $commentId The id of the comment whose author gets the message.
     */
    #[JsonProperty('commentId')]
    public string $commentId;

    /**
     * @var string $text The message, in plain text: 1 to 5000 characters without a NUL character, and no longer than the platform takes (1000 UTF-8 bytes on Instagram, 2000 characters on Messenger).
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   commentId: string,
     *   text: string,
     *   idempotencyKey?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->commentId = $values['commentId'];
        $this->text = $values['text'];
    }
}
