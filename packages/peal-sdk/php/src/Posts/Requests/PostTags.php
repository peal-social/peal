<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

class PostTags extends JsonSerializableType
{
    /**
     * @var array<string> $tagIds The ids of the workspace's tags to file it under, 10 at most, each once. An empty list takes them all off.
     */
    #[JsonProperty('tagIds'), ArrayType(['string'])]
    public array $tagIds;

    /**
     * @param array{
     *   tagIds: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tagIds = $values['tagIds'];
    }
}
