<?php

namespace Peal\Inbox\Comments\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Inbox\Comments\Types\ListThreadsCommentsRequestUnanswered;

class ListThreadsCommentsRequest extends JsonSerializableType
{
    /**
     * @var ?string $channelId Lists only the threads of this channel.
     */
    public ?string $channelId;

    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for the next one. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many threads to answer, from 1 to 100. 30 when left out.
     */
    public ?string $limit;

    /**
     * @var ?string $postId Lists only the threads of this post.
     */
    public ?string $postId;

    /**
     * @var ?value-of<ListThreadsCommentsRequestUnanswered> $unanswered `true` lists only the threads with a comment waiting for an answer.
     */
    public ?string $unanswered;

    /**
     * @param array{
     *   channelId?: ?string,
     *   cursor?: ?string,
     *   limit?: ?string,
     *   postId?: ?string,
     *   unanswered?: ?value-of<ListThreadsCommentsRequestUnanswered>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->postId = $values['postId'] ?? null;
        $this->unanswered = $values['unanswered'] ?? null;
    }
}
