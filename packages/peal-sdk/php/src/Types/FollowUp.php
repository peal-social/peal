<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * What a follow-up rule armed on one channel a post went out on, and what became of it.
 */
class FollowUp extends JsonSerializableType
{
    /**
     * @var DateTime $armedAt When it was armed, in UTC (ISO 8601): when its post went live on the channel, or when its rule started.
     */
    #[JsonProperty('armedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $armedAt;

    /**
     * @var string $channelId The id of the channel it acts on.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var string $id The follow-up's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var value-of<FollowUpKind> $kind Whether it comments or reposts.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var ?int $likes The likes analytics counted when the threshold was reached; null before.
     */
    #[JsonProperty('likes')]
    public ?int $likes;

    /**
     * @var ?DateTime $notBefore When it is tried next, in UTC (ISO 8601), once it was put off: by the platform (unreachable, or slowing the account down), or by Peal, as its rule could not act when it was to go. Nothing goes out before then. Null unless armed and put off.
     */
    #[JsonProperty('notBefore'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $notBefore;

    /**
     * @var ?string $permalink The comment's or the repost's public address, once sent, when the platform gives one; null otherwise.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var ?string $platformPostId The platform's id of the comment or the repost, once sent; null before.
     */
    #[JsonProperty('platformPostId')]
    public ?string $platformPostId;

    /**
     * @var string $postId The id of the post it follows up.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var ?string $reason Why it failed (the platform's or Peal's code), was not confirmed, expired or was cancelled; null otherwise. An expiry says `belowThreshold`, `paused`, `notApproved`, `dailyLimit`, `windowEnded` (the platform put it off until its window ended) or `notGranted` (its channel was never connected again).
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var ?DateTime $sentAt When it went out, in UTC (ISO 8601); null unless sent.
     */
    #[JsonProperty('sentAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $sentAt;

    /**
     * @var value-of<FollowUpStatus> $status Where the follow-up is.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var string $targetId The id of the post's target on the channel: the post's publication there.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @var ?DateTime $triggeredAt When the likes threshold was reached, in UTC (ISO 8601); null before.
     */
    #[JsonProperty('triggeredAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $triggeredAt;

    /**
     * @var ?DateTime $until Until when it waits for the threshold, or for its channel to carry it, in UTC (ISO 8601): 7 days after the post went live. Null unless armed or waiting.
     */
    #[JsonProperty('until'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $until;

    /**
     * @param array{
     *   armedAt: DateTime,
     *   channelId: string,
     *   id: string,
     *   kind: value-of<FollowUpKind>,
     *   postId: string,
     *   status: value-of<FollowUpStatus>,
     *   targetId: string,
     *   likes?: ?int,
     *   notBefore?: ?DateTime,
     *   permalink?: ?string,
     *   platformPostId?: ?string,
     *   reason?: ?string,
     *   sentAt?: ?DateTime,
     *   triggeredAt?: ?DateTime,
     *   until?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->armedAt = $values['armedAt'];
        $this->channelId = $values['channelId'];
        $this->id = $values['id'];
        $this->kind = $values['kind'];
        $this->likes = $values['likes'] ?? null;
        $this->notBefore = $values['notBefore'] ?? null;
        $this->permalink = $values['permalink'] ?? null;
        $this->platformPostId = $values['platformPostId'] ?? null;
        $this->postId = $values['postId'];
        $this->reason = $values['reason'] ?? null;
        $this->sentAt = $values['sentAt'] ?? null;
        $this->status = $values['status'];
        $this->targetId = $values['targetId'];
        $this->triggeredAt = $values['triggeredAt'] ?? null;
        $this->until = $values['until'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
