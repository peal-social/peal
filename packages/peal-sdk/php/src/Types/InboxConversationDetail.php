<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A conversation whole: a page of its messages, those sent from Peal, what its channel can do, and whether the account may answer.
 */
class InboxConversationDetail extends JsonSerializableType
{
    /**
     * @var InboxMessageAbilities $abilities What the conversation's channel can do with its messages.
     */
    #[JsonProperty('abilities')]
    public InboxMessageAbilities $abilities;

    /**
     * @var InboxConversation $conversation The conversation.
     */
    #[JsonProperty('conversation')]
    public InboxConversation $conversation;

    /**
     * @var array<InboxDirectMessage> $messages A page of its messages as the platform gave them, oldest first: the latest, or those before `cursor`.
     */
    #[JsonProperty('messages'), ArrayType([InboxDirectMessage::class])]
    public array $messages;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the page of older messages. Null on the oldest.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @var ?value-of<Platform> $platform The channel's platform. Null once the channel was disconnected.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

    /**
     * @var array<InboxOutgoingMessage> $sent The messages sent from Peal, oldest first.
     */
    #[JsonProperty('sent'), ArrayType([InboxOutgoingMessage::class])]
    public array $sent;

    /**
     * @var InboxReplyWindow $window Whether the account may answer, and until when.
     */
    #[JsonProperty('window')]
    public InboxReplyWindow $window;

    /**
     * @param array{
     *   abilities: InboxMessageAbilities,
     *   conversation: InboxConversation,
     *   messages: array<InboxDirectMessage>,
     *   sent: array<InboxOutgoingMessage>,
     *   window: InboxReplyWindow,
     *   nextCursor?: ?string,
     *   platform?: ?value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->abilities = $values['abilities'];
        $this->conversation = $values['conversation'];
        $this->messages = $values['messages'];
        $this->nextCursor = $values['nextCursor'] ?? null;
        $this->platform = $values['platform'] ?? null;
        $this->sent = $values['sent'];
        $this->window = $values['window'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
