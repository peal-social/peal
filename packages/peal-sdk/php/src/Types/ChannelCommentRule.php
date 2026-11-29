<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a channel can carry of a comment rule.
 */
class ChannelCommentRule extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var value-of<Platform> $platform The channel's platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var value-of<CommentRulePrivateAbility> $privateReply Whether the channel can carry the rule's private reply, whether the rule has one or not.
     */
    #[JsonProperty('privateReply')]
    public string $privateReply;

    /**
     * @var value-of<CommentRuleAbility> $reply Whether the channel can carry the rule's public reply.
     */
    #[JsonProperty('reply')]
    public string $reply;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     *   privateReply: value-of<CommentRulePrivateAbility>,
     *   reply: value-of<CommentRuleAbility>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->platform = $values['platform'];
        $this->privateReply = $values['privateReply'];
        $this->reply = $values['reply'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
