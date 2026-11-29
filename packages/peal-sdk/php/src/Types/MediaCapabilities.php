<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a platform takes of a post's images and videos.
 */
class MediaCapabilities extends JsonSerializableType
{
    /**
     * @var MediaCapabilitiesAltText $altText What the platform takes of each file's alt text.
     */
    #[JsonProperty('altText')]
    public MediaCapabilitiesAltText $altText;

    /**
     * @var ?array<MediaFormat> $formats The file types the platform takes, each with its limits; a type left out is refused. Null when Peal knows none of the platform's media rules yet.
     */
    #[JsonProperty('formats'), ArrayType([MediaFormat::class])]
    public ?array $formats;

    /**
     * @var int $maxCount The most images and videos a post may show, together.
     */
    #[JsonProperty('maxCount')]
    public int $maxCount;

    /**
     * @var ?int $maxTotalByteSize The most bytes all of a part's files may weigh together. Left out where the platform has no such limit.
     */
    #[JsonProperty('maxTotalByteSize')]
    public ?int $maxTotalByteSize;

    /**
     * @var ?int $maxVideos The most videos a post may show. Null when Peal checks no such limit apart from `maxCount`.
     */
    #[JsonProperty('maxVideos')]
    public ?int $maxVideos;

    /**
     * @var ?bool $mixesKinds Whether one post may show images and videos together. Null when Peal does not know.
     */
    #[JsonProperty('mixesKinds')]
    public ?bool $mixesKinds;

    /**
     * @var bool $required Whether the platform publishes nothing without an image or a video.
     */
    #[JsonProperty('required')]
    public bool $required;

    /**
     * @param array{
     *   altText: MediaCapabilitiesAltText,
     *   maxCount: int,
     *   required: bool,
     *   formats?: ?array<MediaFormat>,
     *   maxTotalByteSize?: ?int,
     *   maxVideos?: ?int,
     *   mixesKinds?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->altText = $values['altText'];
        $this->formats = $values['formats'] ?? null;
        $this->maxCount = $values['maxCount'];
        $this->maxTotalByteSize = $values['maxTotalByteSize'] ?? null;
        $this->maxVideos = $values['maxVideos'] ?? null;
        $this->mixesKinds = $values['mixesKinds'] ?? null;
        $this->required = $values['required'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
