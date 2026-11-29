<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;

class ListBoostsAdsRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the page before, for the next page.
     */
    public ?string $cursor;

    /**
     * @var ?string $postId Only the boosts of this post: its id.
     */
    public ?string $postId;

    /**
     * @param array{
     *   cursor?: ?string,
     *   postId?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->postId = $values['postId'] ?? null;
    }
}
