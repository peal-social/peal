<?php

namespace Peal\Automations\FollowUps\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\FollowUpRuleStatus;

class ListFollowUpsRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor Where the page starts: the `nextCursor` of the page before. The first page when left out.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many rules to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?string $postId Answers only the rules of this post.
     */
    public ?string $postId;

    /**
     * @var ?value-of<FollowUpRuleStatus> $status Where a follow-up rule is. `active`: it acts. `paused`: it sends nothing until it is set going again. `ended`: it acts no more, and `endedReason` says why.
     */
    public ?string $status;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   postId?: ?string,
     *   status?: ?value-of<FollowUpRuleStatus>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->postId = $values['postId'] ?? null;
        $this->status = $values['status'] ?? null;
    }
}
