<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A comment a rule matched, and what came of it. For a rule with a private reply, a comment it `replied` to also has `privateReplyId`, the private reply made, or `privateCode`, why none was: `waiting` for the public reply to be out; `stopped` (the rule was stopped, paused or lost its private text first); `publicReplyFailed`, `publicReplyUnconfirmed` or `publicReplyWithdrawn` (no private reply follows a public one that is not out); the channel's private ability (`messagesOff`, `noApi`, `unsupported`, `reconnect`, `textTooLong`); or the inbox's refusal, by its name (`MissingPermission` when whoever started the rule may no longer send private replies, `PrivateReplyPending` when the comment has one already, `PrivateReplyNotPossible` past the 7 days, `AllowanceReached`, and others). `privateReplyId`, `privateCode` and `privateStatus` are null to a reader who may not read private replies (engagement:readMessages and, for an application, the owner's consent).
 */
class CommentRuleMatch extends JsonSerializableType
{
    /**
     * @var ?string $code The inbox's refusal, by its name, when `outcome` is `refused`. Null otherwise.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var string $commentId The id of the comment the rule matched, as the inbox shows it.
     */
    #[JsonProperty('commentId')]
    public string $commentId;

    /**
     * @var DateTime $lookedAt When the rule looked at the comment, in UTC (ISO 8601).
     */
    #[JsonProperty('lookedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $lookedAt;

    /**
     * @var value-of<CommentRuleOutcome> $outcome What came of the comment.
     */
    #[JsonProperty('outcome')]
    public string $outcome;

    /**
     * @var ?string $privateCode Why the rule made no private reply to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.
     */
    #[JsonProperty('privateCode')]
    public ?string $privateCode;

    /**
     * @var ?string $privateReplyId The id of the private reply the rule made to a comment it `replied` to. Null otherwise, for a rule without a private reply, and to a reader who may not read private replies.
     */
    #[JsonProperty('privateReplyId')]
    public ?string $privateReplyId;

    /**
     * @var ?value-of<CommentRulePrivateStatus> $privateStatus Where the private reply stands. Null when none was made, once it is purged, and to a reader who may not read private replies.
     */
    #[JsonProperty('privateStatus')]
    public ?string $privateStatus;

    /**
     * @var ?string $replyId The id of the public reply, as the inbox shows it, when `outcome` is `replied`. Null otherwise.
     */
    #[JsonProperty('replyId')]
    public ?string $replyId;

    /**
     * @param array{
     *   commentId: string,
     *   lookedAt: DateTime,
     *   outcome: value-of<CommentRuleOutcome>,
     *   code?: ?string,
     *   privateCode?: ?string,
     *   privateReplyId?: ?string,
     *   privateStatus?: ?value-of<CommentRulePrivateStatus>,
     *   replyId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->commentId = $values['commentId'];
        $this->lookedAt = $values['lookedAt'];
        $this->outcome = $values['outcome'];
        $this->privateCode = $values['privateCode'] ?? null;
        $this->privateReplyId = $values['privateReplyId'] ?? null;
        $this->privateStatus = $values['privateStatus'] ?? null;
        $this->replyId = $values['replyId'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
