<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a Threads account. Scheduling needs none of them; `linkAttachment` is for a post without media.
 */
class ThreadsOptions extends JsonSerializableType
{
    /**
     * @var ?string $linkAttachment The https address Threads previews under a post of text alone, 2048 characters at most. Refused on a post with media.
     */
    #[JsonProperty('linkAttachment')]
    public ?string $linkAttachment;

    /**
     * @var ?value-of<ThreadsReplyControl> $replyControl Who may reply to the post. `everyone` when left out.
     */
    #[JsonProperty('replyControl')]
    public ?string $replyControl;

    /**
     * @var ?string $topicTag The post's one topic: 50 characters at most, without "." or "&".
     */
    #[JsonProperty('topicTag')]
    public ?string $topicTag;

    /**
     * @param array{
     *   linkAttachment?: ?string,
     *   replyControl?: ?value-of<ThreadsReplyControl>,
     *   topicTag?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->linkAttachment = $values['linkAttachment'] ?? null;
        $this->replyControl = $values['replyControl'] ?? null;
        $this->topicTag = $values['topicTag'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
