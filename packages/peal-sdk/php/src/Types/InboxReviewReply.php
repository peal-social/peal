<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A public answer to a review, sent from Peal as the location. A review holds one reply on the platform: a new one replaces it.
 */
class InboxReviewReply extends JsonSerializableType
{
    /**
     * @var ?string $authorId The user id of the member who wrote it. Null for an API key, and once their account is closed.
     */
    #[JsonProperty('authorId')]
    public ?string $authorId;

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
     * @var ?value-of<InboxReviewReplyReason> $reason Why it failed or is unconfirmed. Null otherwise.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var string $reviewId The id of the review it answers.
     */
    #[JsonProperty('reviewId')]
    public string $reviewId;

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
     * @var string $text The reply, in plain text.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @var string $threadId The id of the location's thread.
     */
    #[JsonProperty('threadId')]
    public string $threadId;

    /**
     * @param array{
     *   createdAt: DateTime,
     *   id: string,
     *   reviewId: string,
     *   status: value-of<InboxReplyStatus>,
     *   text: string,
     *   threadId: string,
     *   authorId?: ?string,
     *   reason?: ?value-of<InboxReviewReplyReason>,
     *   settledAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->authorId = $values['authorId'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->reason = $values['reason'] ?? null;
        $this->reviewId = $values['reviewId'];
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
