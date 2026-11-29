<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of posts, in the order asked.
 */
class PostPage extends JsonSerializableType
{
    /**
     * @var array<PostChannel> $channels The channels the page's posts go to that are still connected, with their platforms, so a client names each target without another call.
     */
    #[JsonProperty('channels'), ArrayType([PostChannel::class])]
    public array $channels;

    /**
     * @var array<Post> $items The posts of the page, in the order asked.
     */
    #[JsonProperty('items'), ArrayType([Post::class])]
    public array $items;

    /**
     * @var ?string $nextCursor The cursor of the next page, to send as `cursor`. Null on the last page.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   channels: array<PostChannel>,
     *   items: array<Post>,
     *   nextCursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channels = $values['channels'];
        $this->items = $values['items'];
        $this->nextCursor = $values['nextCursor'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
