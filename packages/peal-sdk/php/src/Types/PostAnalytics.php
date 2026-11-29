<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What analytics read of a post, channel by channel.
 */
class PostAnalytics extends JsonSerializableType
{
    /**
     * @var string $postId The post's id.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var array<TargetMetrics> $targets One entry per channel the post went live on, in the order it did. Empty while the post is not published, or its counts were not read yet.
     */
    #[JsonProperty('targets'), ArrayType([TargetMetrics::class])]
    public array $targets;

    /**
     * @param array{
     *   postId: string,
     *   targets: array<TargetMetrics>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->postId = $values['postId'];
        $this->targets = $values['targets'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
