<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A post of the workspace: what it says, when it goes out, and where it stands on each of its channels.
 */
class Post extends JsonSerializableType
{
    /**
     * @var ?string $authorId The id of the user who created it. Null when an API key did.
     */
    #[JsonProperty('authorId')]
    public ?string $authorId;

    /**
     * @var PostContent $content What it says.
     */
    #[JsonProperty('content')]
    public PostContent $content;

    /**
     * @var ?PostOrigin $createdVia How it was created. Null on a post from before Peal kept this.
     */
    #[JsonProperty('createdVia')]
    public ?PostOrigin $createdVia;

    /**
     * @var string $id The post's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?int $occurrence Its place among the posts of the recycling rule that made it, the source post being the first. Null unless a recycling rule made it.
     */
    #[JsonProperty('occurrence')]
    public ?int $occurrence;

    /**
     * @var ?value-of<PostOutcome> $outcome How it ended. Null until its status is `finished`.
     */
    #[JsonProperty('outcome')]
    public ?string $outcome;

    /**
     * @var ?string $queueId The id of the queue that gave it its time. Null for a time chosen by hand, and once that queue is deleted. A post moved by hand keeps it, and holds the queue's slot only while it is on that slot's instant.
     */
    #[JsonProperty('queueId')]
    public ?string $queueId;

    /**
     * @var ?string $recyclingId The id of the recycling rule that made it. Null for any other post.
     */
    #[JsonProperty('recyclingId')]
    public ?string $recyclingId;

    /**
     * @var ?PostSchedule $schedule When it goes out. Null on a draft. A cancelled post keeps the time it had.
     */
    #[JsonProperty('schedule')]
    public ?PostSchedule $schedule;

    /**
     * @var ?string $scheduledBy The id of the user who last scheduled or moved it. Null on a draft, when an API key did, or on a post from before Peal kept this.
     */
    #[JsonProperty('scheduledBy')]
    public ?string $scheduledBy;

    /**
     * @var ?PostOrigin $scheduledVia How it was last scheduled or moved. Null on a draft, or on a post from before Peal kept this.
     */
    #[JsonProperty('scheduledVia')]
    public ?PostOrigin $scheduledVia;

    /**
     * @var bool $shortenLinks Whether its links go out shortened, where the server has short links: as its request said, or else the workspace's default when it was made.
     */
    #[JsonProperty('shortenLinks')]
    public bool $shortenLinks;

    /**
     * @var value-of<PostStatus> $status Where the post is in its life.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var array<string> $tagIds The ids of the workspace's tags it is filed under, as `posts.tags.list` answers them.
     */
    #[JsonProperty('tagIds'), ArrayType(['string'])]
    public array $tagIds;

    /**
     * @var array<PostTarget> $targets One per channel it goes to, oldest first.
     */
    #[JsonProperty('targets'), ArrayType([PostTarget::class])]
    public array $targets;

    /**
     * @var ?array<PostWarning> $warnings What the request that made it should know of, on that request's answer only, such as channels of a set it named that are no longer connected, which the post was made without. Left out when there is nothing to say.
     */
    #[JsonProperty('warnings'), ArrayType([PostWarning::class])]
    public ?array $warnings;

    /**
     * @param array{
     *   content: PostContent,
     *   id: string,
     *   shortenLinks: bool,
     *   status: value-of<PostStatus>,
     *   tagIds: array<string>,
     *   targets: array<PostTarget>,
     *   authorId?: ?string,
     *   createdVia?: ?PostOrigin,
     *   occurrence?: ?int,
     *   outcome?: ?value-of<PostOutcome>,
     *   queueId?: ?string,
     *   recyclingId?: ?string,
     *   schedule?: ?PostSchedule,
     *   scheduledBy?: ?string,
     *   scheduledVia?: ?PostOrigin,
     *   warnings?: ?array<PostWarning>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->authorId = $values['authorId'] ?? null;
        $this->content = $values['content'];
        $this->createdVia = $values['createdVia'] ?? null;
        $this->id = $values['id'];
        $this->occurrence = $values['occurrence'] ?? null;
        $this->outcome = $values['outcome'] ?? null;
        $this->queueId = $values['queueId'] ?? null;
        $this->recyclingId = $values['recyclingId'] ?? null;
        $this->schedule = $values['schedule'] ?? null;
        $this->scheduledBy = $values['scheduledBy'] ?? null;
        $this->scheduledVia = $values['scheduledVia'] ?? null;
        $this->shortenLinks = $values['shortenLinks'];
        $this->status = $values['status'];
        $this->tagIds = $values['tagIds'];
        $this->targets = $values['targets'];
        $this->warnings = $values['warnings'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
