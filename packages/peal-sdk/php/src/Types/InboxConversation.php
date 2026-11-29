<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A private conversation of a channel's account with other accounts.
 */
class InboxConversation extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel whose account is in the conversation.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var string $id The conversation's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?DateTime $lastIncomingAt When someone other than the account last wrote, in UTC (ISO 8601). Null when nobody did in the messages Peal keeps.
     */
    #[JsonProperty('lastIncomingAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastIncomingAt;

    /**
     * @var DateTime $lastMessageAt When the latest message was sent, in UTC (ISO 8601).
     */
    #[JsonProperty('lastMessageAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $lastMessageAt;

    /**
     * @var int $messages How many of its messages Peal keeps, from anyone.
     */
    #[JsonProperty('messages')]
    public int $messages;

    /**
     * @var array<InboxParticipant> $participants The other accounts in the conversation.
     */
    #[JsonProperty('participants'), ArrayType([InboxParticipant::class])]
    public array $participants;

    /**
     * @var ?DateTime $readAt When a member last read or answered the conversation, in UTC (ISO 8601). Null if nobody did.
     */
    #[JsonProperty('readAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $readAt;

    /**
     * @var bool $request Whether the account has yet to accept the conversation on the platform. Answering accepts it.
     */
    #[JsonProperty('request')]
    public bool $request;

    /**
     * @var bool $unread Whether someone wrote since a member last read or answered it.
     */
    #[JsonProperty('unread')]
    public bool $unread;

    /**
     * @param array{
     *   channelId: string,
     *   id: string,
     *   lastMessageAt: DateTime,
     *   messages: int,
     *   participants: array<InboxParticipant>,
     *   request: bool,
     *   unread: bool,
     *   lastIncomingAt?: ?DateTime,
     *   readAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->id = $values['id'];
        $this->lastIncomingAt = $values['lastIncomingAt'] ?? null;
        $this->lastMessageAt = $values['lastMessageAt'];
        $this->messages = $values['messages'];
        $this->participants = $values['participants'];
        $this->readAt = $values['readAt'] ?? null;
        $this->request = $values['request'];
        $this->unread = $values['unread'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
