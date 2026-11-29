<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A channel a page's posts go to, and its platform.
 */
class PostChannel extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var value-of<Platform> $platform The channel's platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @param array{
     *   channelId: string,
     *   platform: value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->platform = $values['platform'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
