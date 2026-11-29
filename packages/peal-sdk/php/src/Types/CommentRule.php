<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A rule that answers comments holding a keyword, by itself.
 */
class CommentRule extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of the channel whose posts' comments the rule answers. Null for a post's rule.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var array<ChannelCommentRule> $channels What each channel the rule answers on can carry.
     */
    #[JsonProperty('channels'), ArrayType([ChannelCommentRule::class])]
    public array $channels;

    /**
     * @var DateTime $createdAt When the rule was started, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?value-of<CommentRuleEndReason> $endedReason Why the rule ended. Null while it is active or paused.
     */
    #[JsonProperty('endedReason')]
    public ?string $endedReason;

    /**
     * @var bool $holdsPrivateReply Whether the rule holds a private reply, whoever reads it. Changing its keywords or reply, or setting it going again, then needs engagement:message.
     */
    #[JsonProperty('holdsPrivateReply')]
    public bool $holdsPrivateReply;

    /**
     * @var string $id The comment rule's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var array<string> $keywords The words the rule listens for, as it matches them: lower case, without accents.
     */
    #[JsonProperty('keywords'), ArrayType(['string'])]
    public array $keywords;

    /**
     * @var array<CommentRuleMatch> $matches The latest comments the rule matched, newest first, 20 at most, with what came of each.
     */
    #[JsonProperty('matches'), ArrayType([CommentRuleMatch::class])]
    public array $matches;

    /**
     * @var ?string $postId The id of the post whose comments the rule answers. Null for a channel's rule.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @var ?string $privateReply The private message sent to the author of each comment the rule answered in public, once that reply is out, where a channel can carry it. Null when the rule has none, and to a reader who may not read private replies.
     */
    #[JsonProperty('privateReply')]
    public ?string $privateReply;

    /**
     * @var string $reply The public reply the rule sends.
     */
    #[JsonProperty('reply')]
    public string $reply;

    /**
     * @var ?string $startedBy The user id of the member who started the rule. Null for an API key, and once they left Peal.
     */
    #[JsonProperty('startedBy')]
    public ?string $startedBy;

    /**
     * @var value-of<CommentRuleStatus> $status Where the rule stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @param array{
     *   channels: array<ChannelCommentRule>,
     *   createdAt: DateTime,
     *   holdsPrivateReply: bool,
     *   id: string,
     *   keywords: array<string>,
     *   matches: array<CommentRuleMatch>,
     *   reply: string,
     *   status: value-of<CommentRuleStatus>,
     *   channelId?: ?string,
     *   endedReason?: ?value-of<CommentRuleEndReason>,
     *   postId?: ?string,
     *   privateReply?: ?string,
     *   startedBy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->channels = $values['channels'];
        $this->createdAt = $values['createdAt'];
        $this->endedReason = $values['endedReason'] ?? null;
        $this->holdsPrivateReply = $values['holdsPrivateReply'];
        $this->id = $values['id'];
        $this->keywords = $values['keywords'];
        $this->matches = $values['matches'];
        $this->postId = $values['postId'] ?? null;
        $this->privateReply = $values['privateReply'] ?? null;
        $this->reply = $values['reply'];
        $this->startedBy = $values['startedBy'] ?? null;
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
