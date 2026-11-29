<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\PostOriginVia;
use DateTime;
use Peal\Types\PostOutcome;
use Peal\Types\Platform;
use Peal\Posts\Types\ListPostsRequestRemoved;
use Peal\Types\PostSort;
use Peal\Types\PostStatus;

class ListPostsRequest extends JsonSerializableType
{
    /**
     * @var ?string $authorId Only the posts this user created, by the user's id.
     */
    public ?string $authorId;

    /**
     * @var ?string $channelId Only the posts with a target on this channel. The channel's id, as `channels.list` answers it.
     */
    public ?string $channelId;

    /**
     * @var ?value-of<PostOriginVia> $createdVia Only the posts created this way: `web`, `apiKey` or `application`.
     */
    public ?string $createdVia;

    /**
     * @var ?string $cursor Where the page starts: the `nextCursor` of the page before, sent with the same filters and sort. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?DateTime $from Only the posts scheduled at or after this instant, in UTC (ISO 8601). Leaves out posts without a time.
     */
    public ?DateTime $from;

    /**
     * @var ?string $limit How many posts to answer, from 1 to 100. 20 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<PostOutcome> $outcome Only the finished posts that ended this way.
     */
    public ?string $outcome;

    /**
     * @var ?value-of<Platform> $platform Only the posts with a target on a connected channel of this platform.
     */
    public ?string $platform;

    /**
     * @var ?string $queueId Only the posts this queue placed, by the queue's id.
     */
    public ?string $queueId;

    /**
     * @var ?string $recyclingId Only the posts this recycling rule made, by the rule's id.
     */
    public ?string $recyclingId;

    /**
     * @var ?value-of<ListPostsRequestRemoved> $removed `true`: only the posts Peal deleted from at least one channel's platform. `false`: only the posts deleted from none.
     */
    public ?string $removed;

    /**
     * @var ?value-of<PostSort> $sort How the posts are ordered. `createdDesc` when left out.
     */
    public ?string $sort;

    /**
     * @var ?value-of<PostStatus> $status Only the posts in this status.
     */
    public ?string $status;

    /**
     * @var ?string $tagId Only the posts filed under this tag, by the tag's id, as `posts.tags.list` answers it.
     */
    public ?string $tagId;

    /**
     * @var ?DateTime $to Only the posts scheduled before this instant, excluded, in UTC (ISO 8601). Leaves out posts without a time.
     */
    public ?DateTime $to;

    /**
     * @param array{
     *   authorId?: ?string,
     *   channelId?: ?string,
     *   createdVia?: ?value-of<PostOriginVia>,
     *   cursor?: ?string,
     *   from?: ?DateTime,
     *   limit?: ?string,
     *   outcome?: ?value-of<PostOutcome>,
     *   platform?: ?value-of<Platform>,
     *   queueId?: ?string,
     *   recyclingId?: ?string,
     *   removed?: ?value-of<ListPostsRequestRemoved>,
     *   sort?: ?value-of<PostSort>,
     *   status?: ?value-of<PostStatus>,
     *   tagId?: ?string,
     *   to?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->authorId = $values['authorId'] ?? null;
        $this->channelId = $values['channelId'] ?? null;
        $this->createdVia = $values['createdVia'] ?? null;
        $this->cursor = $values['cursor'] ?? null;
        $this->from = $values['from'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->outcome = $values['outcome'] ?? null;
        $this->platform = $values['platform'] ?? null;
        $this->queueId = $values['queueId'] ?? null;
        $this->recyclingId = $values['recyclingId'] ?? null;
        $this->removed = $values['removed'] ?? null;
        $this->sort = $values['sort'] ?? null;
        $this->status = $values['status'] ?? null;
        $this->tagId = $values['tagId'] ?? null;
        $this->to = $values['to'] ?? null;
    }
}
