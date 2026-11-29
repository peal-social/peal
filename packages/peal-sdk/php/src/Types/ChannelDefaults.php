<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The default options of a channel, which a workspace's new posts take there when they give none.
 */
class ChannelDefaults extends JsonSerializableType
{
    /**
     * @var ?TargetOptions $options The options new posts take on the channel when they give none there. Null when the channel has none.
     */
    #[JsonProperty('options')]
    public ?TargetOptions $options;

    /**
     * @param array{
     *   options?: ?TargetOptions,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->options = $values['options'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
