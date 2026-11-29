<?php

namespace Peal\Inbox\Reviews\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Inbox\Reviews\Types\ListThreadsReviewsRequestUnanswered;

class ListThreadsReviewsRequest extends JsonSerializableType
{
    /**
     * @var ?string $channelId Lists only the location of this channel.
     */
    public ?string $channelId;

    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for the next one. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many locations to answer, from 1 to 100. 30 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<ListThreadsReviewsRequestUnanswered> $unanswered `true` lists only the locations with a review waiting for an answer.
     */
    public ?string $unanswered;

    /**
     * @param array{
     *   channelId?: ?string,
     *   cursor?: ?string,
     *   limit?: ?string,
     *   unanswered?: ?value-of<ListThreadsReviewsRequestUnanswered>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->unanswered = $values['unanswered'] ?? null;
    }
}
