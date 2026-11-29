<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A queue's name, time zone, slots and channels, as a member writes them.
 */
class QueueDetails extends JsonSerializableType
{
    /**
     * @var ?array<string> $channelIds The ids of the channels a post added to it goes to when it names none, 50 at most, each once, connected now. Left out, none: a post added to it then names its channels.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public ?array $channelIds;

    /**
     * @var ?string $channelSetId The id of a channel set such a post goes to as well, as `channels.sets.list` answers it. Left out, none.
     */
    #[JsonProperty('channelSetId')]
    public ?string $channelSetId;

    /**
     * @var ?bool $isDefault True to make it the workspace's default queue, instead of the one that was. Left out, false; the first queue of a workspace is its default.
     */
    #[JsonProperty('isDefault')]
    public ?bool $isDefault;

    /**
     * @var string $name The queue's name: 60 characters at most, on one line, with no spaces at either end. No other queue of the workspace may have it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<QueueSlot> $slots Its week: 100 slots at most, each day and time once.
     */
    #[JsonProperty('slots'), ArrayType([QueueSlot::class])]
    public array $slots;

    /**
     * @var string $timeZone The IANA time zone of its slots, such as `Europe/Paris`, kept as written. An offset such as `+01:00` is refused.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @param array{
     *   name: string,
     *   slots: array<QueueSlot>,
     *   timeZone: string,
     *   channelIds?: ?array<string>,
     *   channelSetId?: ?string,
     *   isDefault?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'] ?? null;
        $this->channelSetId = $values['channelSetId'] ?? null;
        $this->isDefault = $values['isDefault'] ?? null;
        $this->name = $values['name'];
        $this->slots = $values['slots'];
        $this->timeZone = $values['timeZone'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
