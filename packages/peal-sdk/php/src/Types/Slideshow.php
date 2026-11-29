<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;
use Peal\Core\Types\Union;
use Peal\Core\Types\ArrayType;

/**
 * A slide video the workspace asked for, a job the composition service runs, and where it stands.
 */
class Slideshow extends JsonSerializableType
{
    /**
     * @var value-of<ImageAspect> $aspect The video's aspect.
     */
    #[JsonProperty('aspect')]
    public string $aspect;

    /**
     * @var DateTime $createdAt When the job was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var (
     *    float
     *   |value-of<NonFiniteNumber>
     * ) $durationSeconds How long the video lasts, in seconds: the slides' length in all, or, for an edit, the latest end of its clips.
     */
    #[JsonProperty('durationSeconds'), Union('float', 'string')]
    public float|string $durationSeconds;

    /**
     * @var ?DateTime $finishedAt When it ended, in UTC (ISO 8601). Null until it `succeeded` or `failed`.
     */
    #[JsonProperty('finishedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $finishedAt;

    /**
     * @var string $id The job's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var array<string> $imageMediaIds The ids of the slides' images, in the order they show. For an edit, every library file it names, images or not.
     */
    #[JsonProperty('imageMediaIds'), ArrayType(['string'])]
    public array $imageMediaIds;

    /**
     * @var ?string $mediaId The id of the video in the media library. Null until it `succeeded`.
     */
    #[JsonProperty('mediaId')]
    public ?string $mediaId;

    /**
     * @var ?value-of<SlideshowFailureReason> $reason Why it failed. Null unless it `failed`.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var bool $sandbox Whether the service's sandbox composed it, which watermarks every video.
     */
    #[JsonProperty('sandbox')]
    public bool $sandbox;

    /**
     * @var ?DateTime $startedAt When the service was asked, in UTC (ISO 8601). Null while it is `queued`.
     */
    #[JsonProperty('startedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $startedAt;

    /**
     * @var value-of<SlideshowStatus> $status Where the job stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var ?string $voiceoverMediaId The id of the voice-over it plays. Null when it has none.
     */
    #[JsonProperty('voiceoverMediaId')]
    public ?string $voiceoverMediaId;

    /**
     * @param array{
     *   aspect: value-of<ImageAspect>,
     *   createdAt: DateTime,
     *   durationSeconds: (
     *    float
     *   |value-of<NonFiniteNumber>
     * ),
     *   id: string,
     *   imageMediaIds: array<string>,
     *   sandbox: bool,
     *   status: value-of<SlideshowStatus>,
     *   finishedAt?: ?DateTime,
     *   mediaId?: ?string,
     *   reason?: ?value-of<SlideshowFailureReason>,
     *   startedAt?: ?DateTime,
     *   voiceoverMediaId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aspect = $values['aspect'];
        $this->createdAt = $values['createdAt'];
        $this->durationSeconds = $values['durationSeconds'];
        $this->finishedAt = $values['finishedAt'] ?? null;
        $this->id = $values['id'];
        $this->imageMediaIds = $values['imageMediaIds'];
        $this->mediaId = $values['mediaId'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->sandbox = $values['sandbox'];
        $this->startedAt = $values['startedAt'] ?? null;
        $this->status = $values['status'];
        $this->voiceoverMediaId = $values['voiceoverMediaId'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
