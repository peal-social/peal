<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A short address a post went out with on one channel, and how many visits it had over the period. The count is approximate: automated readers are left out by their names, and nothing about the visitors is kept.
 */
class ShortLink extends JsonSerializableType
{
    /**
     * @var string $channelId The id of the channel the post went out on with the link.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var int $clicks The clicks counted over the period asked.
     */
    #[JsonProperty('clicks')]
    public int $clicks;

    /**
     * @var DateTime $createdAt When the short link was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $destination Where the link leads: the address the post's text held.
     */
    #[JsonProperty('destination')]
    public string $destination;

    /**
     * @var bool $disabled Whether the server's staff turned the link off: it then answers 410.
     */
    #[JsonProperty('disabled')]
    public bool $disabled;

    /**
     * @var string $id The short link's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var int $part The part of the post the link is in: 0 for the post itself, then the parts of its thread.
     */
    #[JsonProperty('part')]
    public int $part;

    /**
     * @var string $postId The id of the post the link went out with.
     */
    #[JsonProperty('postId')]
    public string $postId;

    /**
     * @var ?string $shortUrl The short address, on this server's base; null once the server has none.
     */
    #[JsonProperty('shortUrl')]
    public ?string $shortUrl;

    /**
     * @var string $targetId The id of the post's target on the channel, as the post lists it in `targets`.
     */
    #[JsonProperty('targetId')]
    public string $targetId;

    /**
     * @param array{
     *   channelId: string,
     *   clicks: int,
     *   createdAt: DateTime,
     *   destination: string,
     *   disabled: bool,
     *   id: string,
     *   part: int,
     *   postId: string,
     *   targetId: string,
     *   shortUrl?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->clicks = $values['clicks'];
        $this->createdAt = $values['createdAt'];
        $this->destination = $values['destination'];
        $this->disabled = $values['disabled'];
        $this->id = $values['id'];
        $this->part = $values['part'];
        $this->postId = $values['postId'];
        $this->shortUrl = $values['shortUrl'] ?? null;
        $this->targetId = $values['targetId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
