<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A weekly timetable of slots in a time zone, for some channels and one channel set at most. A post added to it takes its next free slot.
 */
class Queue extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of the channels a post added to it goes to when it names none, as saved.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var ?string $channelSetId The id of the channel set such a post goes to as well. Null when none.
     */
    #[JsonProperty('channelSetId')]
    public ?string $channelSetId;

    /**
     * @var DateTime $createdAt When the queue was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var string $id The queue's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var bool $isDefault Whether it is the workspace's default queue, which a post added to no queue in particular takes.
     */
    #[JsonProperty('isDefault')]
    public bool $isDefault;

    /**
     * @var string $name The queue's name. No other queue of the workspace has it, whatever its case.
     */
    #[JsonProperty('name')]
    public string $name;

    /**
     * @var array<QueueSlot> $slots Its week, by day and time.
     */
    #[JsonProperty('slots'), ArrayType([QueueSlot::class])]
    public array $slots;

    /**
     * @var string $timeZone The IANA time zone its slots are wall-clock times of, such as `Europe/Paris`.
     */
    #[JsonProperty('timeZone')]
    public string $timeZone;

    /**
     * @var array<string> $unavailableChannelIds Those of `channelIds` disconnected since: a post that takes the queue's channels skips them, and says so in its `warnings`.
     */
    #[JsonProperty('unavailableChannelIds'), ArrayType(['string'])]
    public array $unavailableChannelIds;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   createdAt: DateTime,
     *   id: string,
     *   isDefault: bool,
     *   name: string,
     *   slots: array<QueueSlot>,
     *   timeZone: string,
     *   unavailableChannelIds: array<string>,
     *   channelSetId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->channelSetId = $values['channelSetId'] ?? null;
        $this->createdAt = $values['createdAt'];
        $this->id = $values['id'];
        $this->isDefault = $values['isDefault'];
        $this->name = $values['name'];
        $this->slots = $values['slots'];
        $this->timeZone = $values['timeZone'];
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
