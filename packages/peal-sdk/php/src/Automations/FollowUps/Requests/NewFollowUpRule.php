<?php

namespace Peal\Automations\FollowUps\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewFollowUpRule extends JsonSerializableType
{
    /**
     * @var ?string $channelId The id of the channel whose posts, published from now on, it acts on. Give it or `postId`, not both.
     */
    #[JsonProperty('channelId')]
    public ?string $channelId;

    /**
     * @var ?string $comment The comment it publishes under the post, as the account's own reply: 10000 characters at most, and no longer than each channel's platform takes. No comment when left out.
     */
    #[JsonProperty('comment')]
    public ?string $comment;

    /**
     * @var int $likes How many likes a post must have, as analytics last counted them, before the rule acts on it: from 1 to 1,000,000.
     */
    #[JsonProperty('likes')]
    public int $likes;

    /**
     * @var ?string $postId The id of the post it acts on, on each of its channels that can carry it. Give it or `channelId`, not both.
     */
    #[JsonProperty('postId')]
    public ?string $postId;

    /**
     * @var ?bool $repost Whether it reposts the post. False when left out.
     */
    #[JsonProperty('repost')]
    public ?bool $repost;

    /**
     * @param array{
     *   likes: int,
     *   channelId?: ?string,
     *   comment?: ?string,
     *   postId?: ?string,
     *   repost?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->comment = $values['comment'] ?? null;
        $this->likes = $values['likes'];
        $this->postId = $values['postId'] ?? null;
        $this->repost = $values['repost'] ?? null;
    }
}
