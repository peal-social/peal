<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class BulkPostResultCreated extends JsonSerializableType
{
    /**
     * @var int $index The post's place in the request, from 0.
     */
    #[JsonProperty('index')]
    public int $index;

    /**
     * @var Post $post The post made.
     */
    #[JsonProperty('post')]
    public Post $post;

    /**
     * @var bool $replayed True when its idempotency key answered a post an earlier request made, as that post now stands.
     */
    #[JsonProperty('replayed')]
    public bool $replayed;

    /**
     * @param array{
     *   index: int,
     *   post: Post,
     *   replayed: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->index = $values['index'];
        $this->post = $values['post'];
        $this->replayed = $values['replayed'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
