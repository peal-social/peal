<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A thread whole: its comments, the replies sent from Peal, and what its channel can do.
 */
class InboxThreadDetail extends JsonSerializableType
{
    /**
     * @var InboxAbilities $abilities What the thread's channel can do about its comments.
     */
    #[JsonProperty('abilities')]
    public InboxAbilities $abilities;

    /**
     * @var array<InboxComment> $comments The thread's comments, oldest first.
     */
    #[JsonProperty('comments'), ArrayType([InboxComment::class])]
    public array $comments;

    /**
     * @var ?value-of<Platform> $platform The channel's platform. Null once the channel was disconnected.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

    /**
     * @var array<InboxReply> $replies The replies sent from Peal, oldest first.
     */
    #[JsonProperty('replies'), ArrayType([InboxReply::class])]
    public array $replies;

    /**
     * @var InboxThread $thread The thread.
     */
    #[JsonProperty('thread')]
    public InboxThread $thread;

    /**
     * @param array{
     *   abilities: InboxAbilities,
     *   comments: array<InboxComment>,
     *   replies: array<InboxReply>,
     *   thread: InboxThread,
     *   platform?: ?value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->abilities = $values['abilities'];
        $this->comments = $values['comments'];
        $this->platform = $values['platform'] ?? null;
        $this->replies = $values['replies'];
        $this->thread = $values['thread'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
