<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A private message sent from Peal to a conversation, as the channel's account.
 */
class InboxOutgoingMessage extends JsonSerializableType
{
    /**
     * @var ?string $authorId The user id of the member who wrote it. Null for an API key, and once their account is closed.
     */
    #[JsonProperty('authorId')]
    public ?string $authorId;

    /**
     * @var string $conversationId The id of the conversation it went to.
     */
    #[JsonProperty('conversationId')]
    public string $conversationId;

    /**
     * @var DateTime $createdAt When the message was written, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The message's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $platformMessageId The message's id on the platform. Null until it went out, and when a member confirmed it by hand.
     */
    #[JsonProperty('platformMessageId')]
    public ?string $platformMessageId;

    /**
     * @var ?value-of<InboxOutgoingMessageReason> $reason Why it failed or is unconfirmed. Null otherwise.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var ?DateTime $settledAt When it was sent, failed or left unconfirmed, in UTC (ISO 8601). Null while it is on its way.
     */
    #[JsonProperty('settledAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $settledAt;

    /**
     * @var value-of<InboxOutgoingMessageStatus> $status Where the message stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $text What went out, mentions included.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   conversationId: string,
     *   createdAt: DateTime,
     *   id: string,
     *   status: value-of<InboxOutgoingMessageStatus>,
     *   text: string,
     *   authorId?: ?string,
     *   platformMessageId?: ?string,
     *   reason?: ?value-of<InboxOutgoingMessageReason>,
     *   settledAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->authorId = $values['authorId'] ?? null;
        $this->conversationId = $values['conversationId'];
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->platformMessageId = $values['platformMessageId'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->settledAt = $values['settledAt'] ?? null;
        $this->status = $values['status'];
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
