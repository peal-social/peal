<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How many posts went out on one platform.
 */
class PlatformPosts extends JsonSerializableType
{
    /**
     * @var value-of<Platform> $platform The platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var int $posts How many posts went out on it.
     */
    #[JsonProperty('posts')]
    public int $posts;

    /**
     * @param array{
     *   platform: value-of<Platform>,
     *   posts: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->platform = $values['platform'];
        $this->posts = $values['posts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
