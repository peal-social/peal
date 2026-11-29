<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A selection of the workspace's channels kept under a name, with the options posts take on some of them. A post names it in `channelSets` instead of listing its channels.
 */
class ChannelSet extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of the set's channels as saved, in the order chosen.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var DateTime $createdAt When the set was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The channel set's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var string $name The set's name. No other set of the workspace has it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<ChannelOptions> $options The options posts made with the set take on some of its channels, where the post gives none.
     */
    #[JsonProperty('options'), ArrayType([ChannelOptions::class])]
    public array $options;

    /**
     * @var array<string> $unavailableChannelIds Those of `channelIds` disconnected since: a post made with the set skips them, and says so in its `warnings`.
     */
    #[JsonProperty('unavailableChannelIds'), ArrayType(['string'])]
    public array $unavailableChannelIds;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   createdAt: DateTime,
     *   id: string,
     *   name: string,
     *   options: array<ChannelOptions>,
     *   unavailableChannelIds: array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->name = $values['name'];
        $this->options = $values['options'];
        $this->unavailableChannelIds = $values['unavailableChannelIds'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
