<?php

namespace Peal\Automations\FollowUps\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class FollowUpRuleChange extends JsonSerializableType
{
    /**
     * @var ?string $comment The comment it publishes under the post, as the account's own reply: 10000 characters at most, and no longer than each channel's platform takes. Null takes the comment away.
     */
    #[JsonProperty('comment')]
    public ?string $comment;

    /**
     * @var ?int $likes How many likes a post must have, as analytics last counted them, before the rule acts on it: from 1 to 1,000,000.
     */
    #[JsonProperty('likes')]
    public ?int $likes;

    /**
     * @var ?bool $paused True pauses the rule; false sets a paused rule going again.
     */
    #[JsonProperty('paused')]
    public ?bool $paused;

    /**
     * @var ?bool $repost Whether it reposts the post.
     */
    #[JsonProperty('repost')]
    public ?bool $repost;

    /**
     * @param array{
     *   comment?: ?string,
     *   likes?: ?int,
     *   paused?: ?bool,
     *   repost?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->comment = $values['comment'] ?? null;
        $this->likes = $values['likes'] ?? null;
        $this->paused = $values['paused'] ?? null;
        $this->repost = $values['repost'] ?? null;
    }
}
