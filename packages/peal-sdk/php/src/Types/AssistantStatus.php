<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * What the writing assistant does for the workspace, who does it, and how many requests are left.
 */
class AssistantStatus extends JsonSerializableType
{
    /**
     * @var bool $available Whether the assistant writes for the workspace: it brought its own text provider, or the server has a language model. Clients hide the assistant otherwise.
     */
    #[JsonProperty('available')]
    public bool $available;

    /**
     * @var int $dailyLimit How many requests of the server's model the workspace may send each UTC day. It bounds nothing while `source` is `workspace`. With `month`, the month's most.
     */
    #[JsonProperty('dailyLimit')]
    public int $dailyLimit;

    /**
     * @var AssistantImagesStatus $images Whether the assistant makes images, and on what terms.
     */
    #[JsonProperty('images')]
    public AssistantImagesStatus $images;

    /**
     * @var int $maxTextLength The longest text the assistant takes, in UTF-16 code units.
     */
    #[JsonProperty('maxTextLength')]
    public int $maxTextLength;

    /**
     * @var ?AssistantMonth $month On a server that bills, the month of the server's requests; `dailyLimit`, `remaining` and `resetsAt` then tell the month. Null elsewhere, and while `source` is `workspace`.
     */
    #[JsonProperty('month')]
    public ?AssistantMonth $month;

    /**
     * @var ?value-of<AssistantOffReason> $reason Why the assistant is off when the server could write, or null.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var int $remaining How many requests of the server's model are left today, or this month with `month`.
     */
    #[JsonProperty('remaining')]
    public int $remaining;

    /**
     * @var DateTime $resetsAt When the count starts again, in UTC (ISO 8601): midnight UTC, or the first of next month with `month`.
     */
    #[JsonProperty('resetsAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $resetsAt;

    /**
     * @var AssistantSlideshowsStatus $slideshows Whether the workspace composes slide videos, and how many are left today.
     */
    #[JsonProperty('slideshows')]
    public AssistantSlideshowsStatus $slideshows;

    /**
     * @var ?value-of<AssistantTextSource> $source Who writes the workspace's text, or null when nobody does (`available` false).
     */
    #[JsonProperty('source')]
    public ?string $source;

    /**
     * @var AssistantTranscriptionsStatus $transcriptions Whether the workspace transcribes its audio and videos, and how many are left today.
     */
    #[JsonProperty('transcriptions')]
    public AssistantTranscriptionsStatus $transcriptions;

    /**
     * @var AssistantVideosStatus $videos Whether the workspace makes videos, and how many are left today.
     */
    #[JsonProperty('videos')]
    public AssistantVideosStatus $videos;

    /**
     * @var AssistantVoiceoversStatus $voiceovers Whether the workspace makes voice-overs, and how many are left today.
     */
    #[JsonProperty('voiceovers')]
    public AssistantVoiceoversStatus $voiceovers;

    /**
     * @param array{
     *   available: bool,
     *   dailyLimit: int,
     *   images: AssistantImagesStatus,
     *   maxTextLength: int,
     *   remaining: int,
     *   resetsAt: DateTime,
     *   slideshows: AssistantSlideshowsStatus,
     *   transcriptions: AssistantTranscriptionsStatus,
     *   videos: AssistantVideosStatus,
     *   voiceovers: AssistantVoiceoversStatus,
     *   month?: ?AssistantMonth,
     *   reason?: ?value-of<AssistantOffReason>,
     *   source?: ?value-of<AssistantTextSource>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->available = $values['available'];
        $this->dailyLimit = $values['dailyLimit'];
        $this->images = $values['images'];
        $this->maxTextLength = $values['maxTextLength'];
        $this->month = $values['month'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->remaining = $values['remaining'];
        $this->resetsAt = $values['resetsAt'];
        $this->slideshows = $values['slideshows'];
        $this->source = $values['source'] ?? null;
        $this->transcriptions = $values['transcriptions'];
        $this->videos = $values['videos'];
        $this->voiceovers = $values['voiceovers'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
