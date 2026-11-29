<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a follow-up rule can carry on a platform, on this server, kind by kind. A channel there may still need to be connected again (a Bluesky repost), or take a shorter comment.
 */
class PlatformFollowUps extends JsonSerializableType
{
    /**
     * @var value-of<PlatformFollowUpComment> $comment Whether a rule's comment can go out on the platform, or why not.
     */
    #[JsonProperty('comment')]
    public string $comment;

    /**
     * @var value-of<Platform> $platform The platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var value-of<PlatformFollowUpRepost> $repost Whether a rule's repost can go out on the platform, or why not.
     */
    #[JsonProperty('repost')]
    public string $repost;

    /**
     * @param array{
     *   comment: value-of<PlatformFollowUpComment>,
     *   platform: value-of<Platform>,
     *   repost: value-of<PlatformFollowUpRepost>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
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
