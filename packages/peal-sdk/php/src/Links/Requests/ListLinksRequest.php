<?php

namespace Peal\Links\Requests;

use Peal\Core\Json\JsonSerializableType;
use DateTime;

class ListLinksRequest extends JsonSerializableType
{
    /**
     * @var ?string $channelId Only the short links of this channel: its id.
     */
    public ?string $channelId;

    /**
     * @var ?string $cursor The `nextCursor` of the page before, for the next page.
     */
    public ?string $cursor;

    /**
     * @var ?DateTime $from The first UTC day to count clicks on, YYYY-MM-DD. The period is at most 92 days, both ends included; the 30 days that end today when left out.
     */
    public ?DateTime $from;

    /**
     * @var ?string $limit How many links to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?string $postId Only the short links of this post: its id.
     */
    public ?string $postId;

    /**
     * @var ?DateTime $to The last UTC day to count clicks on, YYYY-MM-DD, included.
     */
    public ?DateTime $to;

    /**
     * @param array{
     *   channelId?: ?string,
     *   cursor?: ?string,
     *   from?: ?DateTime,
     *   limit?: ?string,
     *   postId?: ?string,
     *   to?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->channelId = $values['channelId'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->from = $values['from'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->postId = $values['postId'] ?? null;
        $this->to = $values['to'] ?? null;
    }
}
