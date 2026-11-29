<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The one private message the channel's account sent the author of a comment, on Instagram or a Facebook Page, in answer to that comment. Private correspondence: shown only to whoever may read the workspace's direct messages.
 */
class InboxPrivateReply extends JsonSerializableType
{
    /**
     * @var ?string $authorId The user id of the member who wrote it. Null for an API key, and once their account is closed.
     */
    #[JsonProperty('authorId')]
    public ?string $authorId;

    /**
     * @var string $commentId The id of the comment whose author it went to.
     */
    #[JsonProperty('commentId')]
    public string $commentId;

    /**
     * @var DateTime $createdAt When the private reply was written, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The private reply's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?value-of<InboxPrivateReplyReason> $reason Why it failed or is unconfirmed. Null otherwise.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var ?string $ruleId The id of the comment rule that sent it. Null for a member's own.
     */
    #[JsonProperty('ruleId')]
    public ?string $ruleId;

    /**
     * @var ?DateTime $settledAt When it was sent, failed or left unconfirmed, in UTC (ISO 8601). Null while it is on its way.
     */
    #[JsonProperty('settledAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $settledAt;

    /**
     * @var value-of<InboxPrivateReplyStatus> $status Where the private reply stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $text The message, in plain text.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   commentId: string,
     *   createdAt: DateTime,
     *   id: string,
     *   status: value-of<InboxPrivateReplyStatus>,
     *   text: string,
     *   authorId?: ?string,
     *   reason?: ?value-of<InboxPrivateReplyReason>,
     *   ruleId?: ?string,
     *   settledAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->authorId = $values['authorId'] ?? null;
        $this->commentId = $values['commentId'];
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->reason = $values['reason'] ?? null;
        $this->ruleId = $values['ruleId'] ?? null;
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
