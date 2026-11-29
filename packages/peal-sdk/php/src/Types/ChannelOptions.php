<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The options a post is given on one of its channels.
 */
class ChannelOptions extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var TargetOptions $options The options, of the channel's own platform.
     */
    #[JsonProperty('options')]
    public TargetOptions $options;

    /**
     * @param array{
     *   channelId: string,
     *   options: TargetOptions,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->options = $values['options'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
