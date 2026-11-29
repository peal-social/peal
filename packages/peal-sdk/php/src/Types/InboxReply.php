<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A public answer to a comment, sent from Peal as the channel's account.
 */
class InboxReply extends JsonSerializableType
{
    /**
     * @var ?string $authorId The user id of the member who wrote it. Null for an API key, and once their account is closed.
     */
    #[JsonProperty('authorId')]
    public ?string $authorId;

    /**
     * @var string $commentId The id of the comment it answers.
     */
    #[JsonProperty('commentId')]
    public string $commentId;

    /**
     * @var DateTime $createdAt When the reply was written, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The reply's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $permalink The reply's address on the platform, once sent, when the platform gave one. Null otherwise.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var ?value-of<InboxReplyReason> $reason Why it failed or is unconfirmed. Null otherwise.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var ?DateTime $settledAt When it was sent, failed, left unconfirmed or withdrawn, in UTC (ISO 8601). Null while it is on its way.
     */
    #[JsonProperty('settledAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $settledAt;

    /**
     * @var value-of<InboxReplyStatus> $status Where the reply stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $text The text as it went out. On Mastodon, it starts with the mention of the person answered.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @var string $threadId The id of the thread the reply is in.
     */
    #[JsonProperty('threadId')]
    public string $threadId;

    /**
     * @param array{
     *   commentId: string,
     *   createdAt: DateTime,
     *   id: string,
     *   status: value-of<InboxReplyStatus>,
     *   text: string,
     *   threadId: string,
     *   authorId?: ?string,
     *   permalink?: ?string,
     *   reason?: ?value-of<InboxReplyReason>,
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
        $this->permalink = $values['permalink'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->settledAt = $values['settledAt'] ?? null;
        $this->status = $values['status'];
        $this->text = $values['text'];
        $this->threadId = $values['threadId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
