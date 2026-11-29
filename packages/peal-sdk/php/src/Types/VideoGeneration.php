<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A video the workspace asked its video provider for, and where it stands: a durable job, which ends with a file of the media library or a reason.
 */
class VideoGeneration extends JsonSerializableType
{
    /**
     * @var value-of<ImageAspect> $aspect The video's shape, as asked.
     */
    #[JsonProperty('aspect')]
    public string $aspect;

    /**
     * @var DateTime $createdAt When the video was asked for, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?int $durationSeconds The length asked for, in seconds, or null when the provider picks.
     */
    #[JsonProperty('durationSeconds')]
    public ?int $durationSeconds;

    /**
     * @var ?DateTime $finishedAt When it ended, in UTC (ISO 8601), once `succeeded` or `failed`; null before.
     */
    #[JsonProperty('finishedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $finishedAt;

    /**
     * @var string $id The video job's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $imageMediaId The id of the image of the media library it started from, or null.
     */
    #[JsonProperty('imageMediaId')]
    public ?string $imageMediaId;

    /**
     * @var ?string $mediaId The id of the video in the media library, once `succeeded`; null before, and when it failed.
     */
    #[JsonProperty('mediaId')]
    public ?string $mediaId;

    /**
     * @var ?value-of<VideoFailureReason> $reason Why it failed, once `failed`; null otherwise.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var ?DateTime $startedAt When the provider was asked, in UTC (ISO 8601), once `running`; null while `queued`.
     */
    #[JsonProperty('startedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $startedAt;

    /**
     * @var value-of<VideoGenerationStatus> $status Where the video stands.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @param array{
     *   aspect: value-of<ImageAspect>,
     *   createdAt: DateTime,
     *   id: string,
     *   status: value-of<VideoGenerationStatus>,
     *   durationSeconds?: ?int,
     *   finishedAt?: ?DateTime,
     *   imageMediaId?: ?string,
     *   mediaId?: ?string,
     *   reason?: ?value-of<VideoFailureReason>,
     *   startedAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aspect = $values['aspect'];
        $this->createdAt = $values['createdAt'];
        $this->durationSeconds = $values['durationSeconds'] ?? null;
        $this->finishedAt = $values['finishedAt'] ?? null;
        $this->id = $values['id'];
        $this->imageMediaId = $values['imageMediaId'] ?? null;
        $this->mediaId = $values['mediaId'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->startedAt = $values['startedAt'] ?? null;
        $this->status = $values['status'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
