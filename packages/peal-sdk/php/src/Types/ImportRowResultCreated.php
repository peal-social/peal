<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ImportRowResultCreated extends JsonSerializableType
{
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
     * @var int $row The row's place under the file's first line, from 1. Blank lines are not counted.
     */
    #[JsonProperty('row')]
    public int $row;

    /**
     * @param array{
     *   post: Post,
     *   replayed: bool,
     *   row: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->post = $values['post'];
        $this->replayed = $values['replayed'];
        $this->row = $values['row'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
