<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

/**
 * A rule that follows the workspace's own posts up once they have enough likes: a comment under the post, a repost of it, or both, once each.
 */
class FollowUpRule extends JsonSerializableType
{
    /**
     * @var value-of<FollowUpApprovalState> $approval Whether what the rule sends was approved.
     */
    #[JsonProperty('approval')]
    public string $approval;

    /**
     * @var ?DateTime $approvedAt When it was approved, in UTC (ISO 8601); null unless approved.
     */
    #[JsonProperty('approvedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $approvedAt;

    /**
     * @var ?string $approvedBy The id of the member who approved it; null unless approved, and once their account closed.
     */
    #[JsonProperty('approvedBy')]
    public ?string $approvedBy;

    /**
     * @var array<ChannelFollowUps> $channels What each channel it acts on can carry, kind by kind: its post's channels, or its channel.
     */
    #[JsonProperty('channels'), ArrayType([ChannelFollowUps::class])]
    public array $channels;

    /**
     * @var ?string $channelId The id of the channel whose posts it acts on; null for a post's rule.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var ?string $comment The comment it publishes under the post; null for none.
     */
    #[JsonProperty('comment')]
    public ?string $comment;

    /**
     * @var DateTime $createdAt When the rule was started, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?value-of<FollowUpEndReason> $endedReason Why it ended; null unless it did.
     */
    #[JsonProperty('endedReason')]
    public ?string $endedReason;

    /**
     * @var array<FollowUp> $followUps What it armed, newest first: its latest 20.
     */
    #[JsonProperty('followUps'), ArrayType([FollowUp::class])]
    public array $followUps;

    /**
     * @var string $id The rule's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var int $likes How many likes a post must have before the rule acts on it.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var ?string $postId The id of the post it acts on; null for a channel's rule.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @var bool $repost Whether it reposts the post.
     */
    #[JsonProperty('repost')]
    public bool $repost;

    /**
     * @var ?string $startedBy The id of the member who started it; null for an API key, or once they left Peal.
     */
    #[JsonProperty('startedBy')]
    public ?string $startedBy;

    /**
     * @var PostOrigin $startedVia How it was started: in the web app, with an API key or through an application. It acts as that.
     */
    #[JsonProperty('startedVia')]
    public PostOrigin $startedVia;

    /**
     * @var value-of<FollowUpRuleStatus> $status Whether the rule acts, or why not.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @param array{
     *   approval: value-of<FollowUpApprovalState>,
     *   channels: array<ChannelFollowUps>,
     *   createdAt: DateTime,
     *   followUps: array<FollowUp>,
     *   id: string,
     *   likes: int,
     *   repost: bool,
     *   startedVia: PostOrigin,
     *   status: value-of<FollowUpRuleStatus>,
     *   approvedAt?: ?DateTime,
     *   approvedBy?: ?string,
     *   channelId?: ?string,
     *   comment?: ?string,
     *   endedReason?: ?value-of<FollowUpEndReason>,
     *   postId?: ?string,
     *   startedBy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approval = $values['approval'];
        $this->approvedAt = $values['approvedAt'] ?? null;
        $this->approvedBy = $values['approvedBy'] ?? null;
        $this->channels = $values['channels'];
        $this->channelId = $values['channelId'] ?? null;
        $this->comment = $values['comment'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->endedReason = $values['endedReason'] ?? null;
        $this->followUps = $values['followUps'];
        $this->id = $values['id'];
        $this->likes = $values['likes'];
        $this->postId = $values['postId'] ?? null;
        $this->repost = $values['repost'];
        $this->startedBy = $values['startedBy'] ?? null;
        $this->startedVia = $values['startedVia'];
        $this->status = $values['status'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
