<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A location's reviews whole: the reviews, the replies sent from Peal, and what its channel can do.
 */
class InboxReviewThreadDetail extends JsonSerializableType
{
    /**
     * @var InboxReviewAbilities $abilities What the location's channel can do about its reviews.
     */
    #[JsonProperty('abilities')]
    public InboxReviewAbilities $abilities;

    /**
     * @var ?value-of<Platform> $platform The channel's platform. Null once the channel was disconnected.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

    /**
     * @var array<InboxReviewReply> $replies The replies sent from Peal, oldest first.
     */
    #[JsonProperty('replies'), ArrayType([InboxReviewReply::class])]
    public array $replies;

    /**
     * @var array<InboxReview> $reviews The location's reviews, the latest written or changed first.
     */
    #[JsonProperty('reviews'), ArrayType([InboxReview::class])]
    public array $reviews;

    /**
     * @var InboxReviewThread $thread The location's thread.
     */
    #[JsonProperty('thread')]
    public InboxReviewThread $thread;

    /**
     * @param array{
     *   abilities: InboxReviewAbilities,
     *   replies: array<InboxReviewReply>,
     *   reviews: array<InboxReview>,
     *   thread: InboxReviewThread,
     *   platform?: ?value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->abilities = $values['abilities'];
        $this->platform = $values['platform'] ?? null;
        $this->replies = $values['replies'];
        $this->reviews = $values['reviews'];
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
