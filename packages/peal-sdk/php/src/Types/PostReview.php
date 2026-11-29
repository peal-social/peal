<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A post's review: its comments, oldest first, its approvals, newest first, and the post as each of its channels will receive it now, which is what the pending approval is for. Decide on what this answer shows, with the `id` and `subjectHash` of its pending approval.
 */
class PostReview extends JsonSerializableType
{
    /**
     * @var array<ApprovalRequest> $approvals The approvals asked for the post and what was decided, newest first.
     */
    #[JsonProperty('approvals'), ArrayType([ApprovalRequest::class])]
    public array $approvals;

    /**
     * @var array<ReviewedChannel> $channels The post as each of its channels will receive it now.
     */
    #[JsonProperty('channels'), ArrayType([ReviewedChannel::class])]
    public array $channels;

    /**
     * @var array<ReviewComment> $comments The post's comments, oldest first.
     */
    #[JsonProperty('comments'), ArrayType([ReviewComment::class])]
    public array $comments;

    /**
     * @var array<ReviewedMedia> $media The files the post shows, in order.
     */
    #[JsonProperty('media'), ArrayType([ReviewedMedia::class])]
    public array $media;

    /**
     * @var ?Poll $poll The poll the post asks with its first part. An approval covers it. Left out on a post without one.
     */
    #[JsonProperty('poll')]
    public ?Poll $poll;

    /**
     * @param array{
     *   approvals: array<ApprovalRequest>,
     *   channels: array<ReviewedChannel>,
     *   comments: array<ReviewComment>,
     *   media: array<ReviewedMedia>,
     *   poll?: ?Poll,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->approvals = $values['approvals'];
        $this->channels = $values['channels'];
        $this->comments = $values['comments'];
        $this->media = $values['media'];
        $this->poll = $values['poll'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
