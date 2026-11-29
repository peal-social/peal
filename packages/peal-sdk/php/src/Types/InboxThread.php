<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * The comments under one post that went live on one channel.
 */
class InboxThread extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel the post went live on.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?value-of<InboxCollectionEnd> $collectionEnded Why Peal no longer reads the thread's comments. Null while it reads them.
     */
    #[JsonProperty('collectionEnded')]
    public ?string $collectionEnded;

    /**
     * @var int $comments How many of the thread's comments the platform still shows.
     */
    #[JsonProperty('comments')]
    public int $comments;

    /**
     * @var string $id The thread's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?DateTime $lastCollectedAt When Peal last read the thread's comments, in UTC (ISO 8601). Null before the first read.
     */
    #[JsonProperty('lastCollectedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastCollectedAt;

    /**
     * @var ?DateTime $lastCommentAt When the latest comment the platform still shows was written, in UTC (ISO 8601). Null when there is none.
     */
    #[JsonProperty('lastCommentAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $lastCommentAt;

    /**
     * @var ?string $permalink The post's address on the platform. Null when Peal does not know it.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var string $postId The id of the post.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var DateTime $publishedAt When the post went live on the channel, in UTC (ISO 8601).
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $publishedAt;

    /**
     * @var string $targetId The id of the post's target on that channel, as the posts API lists it.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @var int $unanswered How many of the thread's comments wait for an answer.
     */
    #[JsonProperty('unanswered')]
    public int $unanswered;

    /**
     * @param array{
     *   channelId: string,
     *   comments: int,
     *   id: string,
     *   postId: string,
     *   publishedAt: DateTime,
     *   targetId: string,
     *   unanswered: int,
     *   collectionEnded?: ?value-of<InboxCollectionEnd>,
     *   lastCollectedAt?: ?DateTime,
     *   lastCommentAt?: ?DateTime,
     *   permalink?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->collectionEnded = $values['collectionEnded'] ?? null;
        $this->comments = $values['comments'];
        $this->id = $values['id'];
        $this->lastCollectedAt = $values['lastCollectedAt'] ?? null;
        $this->lastCommentAt = $values['lastCommentAt'] ?? null;
        $this->permalink = $values['permalink'] ?? null;
        $this->postId = $values['postId'];
        $this->publishedAt = $values['publishedAt'];
        $this->targetId = $values['targetId'];
        $this->unanswered = $values['unanswered'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
