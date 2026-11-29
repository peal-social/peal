<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * What a platform takes of one file type. A limit that is null is one the platform does not have, or that Peal does not check.
 */
class MediaFormat extends JsonSerializableType
{
    /**
     * @var value-of<MediaContentType> $contentType The file type these limits are for.
     */
    #[JsonProperty('contentType')]
    public string $contentType;

    /**
     * @var value-of<MediaKind> $kind What kind of file the type is.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var ?float $maxAspectRatio The widest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.
     */
    #[JsonProperty('maxAspectRatio')]
    public ?float $maxAspectRatio;

    /**
     * @var ?int $maxByteSize The largest the file may be, in bytes. Null when Peal checks no such limit.
     */
    #[JsonProperty('maxByteSize')]
    public ?int $maxByteSize;

    /**
     * @var ?int $maxDurationMs The longest the file may play, in milliseconds. Null when Peal checks no such limit.
     */
    #[JsonProperty('maxDurationMs')]
    public ?int $maxDurationMs;

    /**
     * @var ?int $maxMediaWith The most files a post holding a file of this type may show. Null when Peal checks no such limit.
     */
    #[JsonProperty('maxMediaWith')]
    public ?int $maxMediaWith;

    /**
     * @var ?int $maxPixels The most pixels the file may have: its width times its height. Null when Peal checks no such limit.
     */
    #[JsonProperty('maxPixels')]
    public ?int $maxPixels;

    /**
     * @var ?int $maxSide The most pixels each of the width and the height may have. Null when Peal checks no such limit.
     */
    #[JsonProperty('maxSide')]
    public ?int $maxSide;

    /**
     * @var ?int $maxSideSum The most pixels the width and the height may have together. Left out where the platform has no such limit.
     */
    #[JsonProperty('maxSideSum')]
    public ?int $maxSideSum;

    /**
     * @var ?float $minAspectRatio The tallest the file may be: its width divided by its height, the bound included. Null when Peal checks no such limit.
     */
    #[JsonProperty('minAspectRatio')]
    public ?float $minAspectRatio;

    /**
     * @var ?int $minByteSize The smallest the file may be, in bytes. Null when Peal checks no such limit.
     */
    #[JsonProperty('minByteSize')]
    public ?int $minByteSize;

    /**
     * @var ?int $minDurationMs The shortest the file may play, in milliseconds. Null when Peal checks no such limit.
     */
    #[JsonProperty('minDurationMs')]
    public ?int $minDurationMs;

    /**
     * @var ?int $minSide The fewest pixels each of the width and the height may have. Null when Peal checks no such limit.
     */
    #[JsonProperty('minSide')]
    public ?int $minSide;

    /**
     * @param array{
     *   contentType: value-of<MediaContentType>,
     *   kind: value-of<MediaKind>,
     *   maxAspectRatio?: ?float,
     *   maxByteSize?: ?int,
     *   maxDurationMs?: ?int,
     *   maxMediaWith?: ?int,
     *   maxPixels?: ?int,
     *   maxSide?: ?int,
     *   maxSideSum?: ?int,
     *   minAspectRatio?: ?float,
     *   minByteSize?: ?int,
     *   minDurationMs?: ?int,
     *   minSide?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->contentType = $values['contentType'];
        $this->kind = $values['kind'];
        $this->maxAspectRatio = $values['maxAspectRatio'] ?? null;
        $this->maxByteSize = $values['maxByteSize'] ?? null;
        $this->maxDurationMs = $values['maxDurationMs'] ?? null;
        $this->maxMediaWith = $values['maxMediaWith'] ?? null;
        $this->maxPixels = $values['maxPixels'] ?? null;
        $this->maxSide = $values['maxSide'] ?? null;
        $this->maxSideSum = $values['maxSideSum'] ?? null;
        $this->minAspectRatio = $values['minAspectRatio'] ?? null;
        $this->minByteSize = $values['minByteSize'] ?? null;
        $this->minDurationMs = $values['minDurationMs'] ?? null;
        $this->minSide = $values['minSide'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
