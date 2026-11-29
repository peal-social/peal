<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The rule cannot answer, for `reason`: its keywords are none, more than 10 or longer than 60 characters (`keywords`), its reply is empty (`emptyReply`), it answers on no channel of the inbox (`noChannel`: a post's rule needs a post that went out), or (`channels`) no channel can carry its reply, or it is too long for one that could: `channels` says, for each channel, why not; its private reply is empty (`emptyPrivateReply`), or (`privateReply`) no channel that answers can carry it, or it is too long for one that could: each channel's `privateReply` says why not. Nothing was started or changed.
 */
class CommentRuleNotPossibleEncoded extends JsonSerializableType
{
    /**
     * @var value-of<CommentRuleNotPossibleEncodedTag> $tag The kind of object, always `CommentRuleNotPossible`.
     */
    #[JsonProperty('_tag')]
    public string $tag;

    /**
     * @var ?string $code The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $message One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
     */
    #[JsonProperty('message')]
    public ?string $message;

    /**
     * @var ?string $requestId The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var array<ChannelCommentRule> $channels For each channel of the rule, whether it can carry the reply and the private reply, and why not.
     */
    #[JsonProperty('channels'), ArrayType([ChannelCommentRule::class])]
    public array $channels;

    /**
     * @var value-of<CommentRuleRefusal> $reason Why the rule cannot answer.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<CommentRuleNotPossibleEncodedTag>,
     *   channels: array<ChannelCommentRule>,
     *   reason: value-of<CommentRuleRefusal>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->channels = $values['channels'];
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
