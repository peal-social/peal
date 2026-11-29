<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\BulkPost;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class BulkPosts extends JsonSerializableType
{
    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, such as a UUID, that makes the request safe to send again: within 24 hours, the same key with the same body answers what the first request made.
     */
    public ?string $idempotencyKey;

    /**
     * @var array<BulkPost> $posts The posts to create, 1 to 50, taken in order.
     */
    #[JsonProperty('posts'), ArrayType([BulkPost::class])]
    public array $posts;

    /**
     * @param array{
     *   posts: array<BulkPost>,
     *   idempotencyKey?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->posts = $values['posts'];
    }
}
