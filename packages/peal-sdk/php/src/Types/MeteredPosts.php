<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * A month's posts on a platform that bills the server for each post, and how many of them held a link.
 */
class MeteredPosts extends JsonSerializableType
{
    /**
     * @var DateTime $month The month, as its first day (UTC).
     */
    #[JsonProperty('month'), Date(Date::TYPE_DATE)]
    public DateTime $month;

    /**
     * @var value-of<Platform> $platform The platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var int $posts How many posts went out on it that month.
     */
    #[JsonProperty('posts')]
    public int $posts;

    /**
     * @var int $postsWithLinks How many of them held a link.
     */
    #[JsonProperty('postsWithLinks')]
    public int $postsWithLinks;

    /**
     * @param array{
     *   month: DateTime,
     *   platform: value-of<Platform>,
     *   posts: int,
     *   postsWithLinks: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->month = $values['month'];
        $this->platform = $values['platform'];
        $this->posts = $values['posts'];
        $this->postsWithLinks = $values['postsWithLinks'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
