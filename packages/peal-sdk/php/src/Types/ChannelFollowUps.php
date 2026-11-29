<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a channel can carry of a follow-up rule, kind by kind.
 */
class ChannelFollowUps extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var value-of<FollowUpAbility> $comment Whether the rule's comment can go out on the channel, or why not.
     */
    #[JsonProperty('comment')]
    public string $comment;

    /**
     * @var value-of<Platform> $platform The channel's platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var value-of<FollowUpAbility> $repost Whether the rule's repost can go out on the channel, or why not.
     */
    #[JsonProperty('repost')]
    public string $repost;

    /**
     * @param array{
     *   channelId: string,
     *   comment: value-of<FollowUpAbility>,
     *   platform: value-of<Platform>,
     *   repost: value-of<FollowUpAbility>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->comment = $values['comment'];
        $this->platform = $values['platform'];
        $this->repost = $values['repost'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
