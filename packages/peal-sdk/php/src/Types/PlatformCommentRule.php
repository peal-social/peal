<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a comment rule can carry on a platform, on this server, before any channel's own standing. A channel there may still need to be connected again, or, for the private message, its messages turned on, and an Instagram account connected through Meta's unified login sends none.
 */
class PlatformCommentRule extends JsonSerializableType
{
    /**
     * @var value-of<Platform> $platform The platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var value-of<PlatformCommentRulePrivate> $privateReply Whether a rule sends its private reply there.
     */
    #[JsonProperty('privateReply')]
    public string $privateReply;

    /**
     * @var value-of<PlatformCommentRuleReply> $reply Whether a rule answers there.
     */
    #[JsonProperty('reply')]
    public string $reply;

    /**
     * @param array{
     *   platform: value-of<Platform>,
     *   privateReply: value-of<PlatformCommentRulePrivate>,
     *   reply: value-of<PlatformCommentRuleReply>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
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
