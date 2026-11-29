<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use DateTime;
use Peal\Core\Types\Date;

/**
 * What sending a post would come to, with nothing made: `valid`, and everything that would refuse it, all at once.
 */
class PostValidation extends JsonSerializableType
{
    /**
     * @var bool $awaitsApproval Whether the post, sent as it is, would wait for an approval, as the workspace asks of this caller: it would be made with the status `awaitingApproval`, and go out only once approved. False when the request gave no time.
     */
    #[JsonProperty('awaitsApproval')]
    public bool $awaitsApproval;

    /**
     * @var array<ChannelPreview> $channels One preview per channel of the workspace the post names, in the order given.
     */
    #[JsonProperty('channels'), ArrayType([ChannelPreview::class])]
    public array $channels;

    /**
     * @var array<DuplicateOnChannel> $duplicates The channels that already have the same content from another post near its time, which `posts.create` refuses unless told `allowDuplicate`. Empty when the request gave no time, or allowed them.
     */
    #[JsonProperty('duplicates'), ArrayType([DuplicateOnChannel::class])]
    public array $duplicates;

    /**
     * @var ?PlanShortfall $planLimit The limit of the plan the post would pass. Null when the plan has room, on a server that does not bill, or when the request gave no time.
     */
    #[JsonProperty('planLimit')]
    public ?PlanShortfall $planLimit;

    /**
     * @var ?value-of<QueueNoRoom> $queueNoRoom Why the queue the request adds it to has no slot for it. Left out when it has one, or the request adds it to no queue.
     */
    #[JsonProperty('queueNoRoom')]
    public ?string $queueNoRoom;

    /**
     * @var ?DateTime $queueSlot The slot of the queue it would take if sent now, in UTC (ISO 8601), at which everything else was checked. Left out when the request adds it to no queue, or the queue has no free slot.
     */
    #[JsonProperty('queueSlot'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $queueSlot;

    /**
     * @var ?value-of<ScheduleCheck> $schedule Whether its time can be kept. Null when the request gave no time.
     */
    #[JsonProperty('schedule')]
    public ?string $schedule;

    /**
     * @var array<string> $unknownChannels The ids of the channels it names that are not the workspace's.
     */
    #[JsonProperty('unknownChannels'), ArrayType(['string'])]
    public array $unknownChannels;

    /**
     * @var array<string> $unknownMedia The ids of the media it shows that are not the workspace's, or not ready.
     */
    #[JsonProperty('unknownMedia'), ArrayType(['string'])]
    public array $unknownMedia;

    /**
     * @var bool $valid True when nothing in this answer refuses the post. It can still be refused later, if a channel is disconnected or the plan's month fills meanwhile.
     */
    #[JsonProperty('valid')]
    public bool $valid;

    /**
     * @var array<ContentViolation> $violations What is wrong with the post whatever the channel: no channel at all, or a text or options for a channel it does not go to.
     */
    #[JsonProperty('violations'), ArrayType([ContentViolation::class])]
    public array $violations;

    /**
     * @var ?array<PostWarning> $warnings What the post would be made without or meet, such as channels of the sets it names that are no longer connected. Left out when there is nothing to say.
     */
    #[JsonProperty('warnings'), ArrayType([PostWarning::class])]
    public ?array $warnings;

    /**
     * @param array{
     *   awaitsApproval: bool,
     *   channels: array<ChannelPreview>,
     *   duplicates: array<DuplicateOnChannel>,
     *   unknownChannels: array<string>,
     *   unknownMedia: array<string>,
     *   valid: bool,
     *   violations: array<ContentViolation>,
     *   planLimit?: ?PlanShortfall,
     *   queueNoRoom?: ?value-of<QueueNoRoom>,
     *   queueSlot?: ?DateTime,
     *   schedule?: ?value-of<ScheduleCheck>,
     *   warnings?: ?array<PostWarning>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->awaitsApproval = $values['awaitsApproval'];
        $this->channels = $values['channels'];
        $this->duplicates = $values['duplicates'];
        $this->planLimit = $values['planLimit'] ?? null;
        $this->queueNoRoom = $values['queueNoRoom'] ?? null;
        $this->queueSlot = $values['queueSlot'] ?? null;
        $this->schedule = $values['schedule'] ?? null;
        $this->unknownChannels = $values['unknownChannels'];
        $this->unknownMedia = $values['unknownMedia'];
        $this->valid = $values['valid'];
        $this->violations = $values['violations'];
        $this->warnings = $values['warnings'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
