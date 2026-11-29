<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A channel set's name, channels and options, as a member writes them.
 */
class ChannelSetDetails extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of the set's channels, in order, 1 to 50, each once, as `channels.list` answers them. Each must be connected now.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var string $name The set's name: 60 characters at most, on one line, with no spaces at either end. No other set of the workspace may have it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var ?array<ChannelOptions> $options The options posts made with the set take on some of its channels, once per channel. Unfinished options are kept, and checked when a post that takes them is scheduled. Left out, none.
     */
    #[JsonProperty('options'), ArrayType([ChannelOptions::class])]
    public ?array $options;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   name: string,
     *   options?: ?array<ChannelOptions>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->name = $values['name'];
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
