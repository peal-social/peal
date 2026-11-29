<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * How a post goes out on a YouTube channel. Scheduling needs `title` and `madeForKids`; `thumbnailMediaId` names an image of the library, set once the video is uploaded.
 */
class YouTubeOptions extends JsonSerializableType
{
    /**
     * @var ?string $categoryId The id of the video's category, as the `youtubeVideoCategories` lookup answers it: digits, such as "22".
     */
    #[JsonProperty('categoryId')]
    public ?string $categoryId;

    /**
     * @var ?bool $containsSyntheticMedia Whether the video holds altered or synthetic content that looks real, which YouTube labels. False when left out.
     */
    #[JsonProperty('containsSyntheticMedia')]
    public ?bool $containsSyntheticMedia;

    /**
     * @var ?string $defaultLanguage The language of the title and the description, as a BCP 47 tag such as "en" or "pt-BR".
     */
    #[JsonProperty('defaultLanguage')]
    public ?string $defaultLanguage;

    /**
     * @var ?bool $embeddable Whether other sites may embed the video. YouTube decides when left out.
     */
    #[JsonProperty('embeddable')]
    public ?bool $embeddable;

    /**
     * @var ?value-of<YouTubeLicense> $license The video's licence. YouTube decides when left out, from the channel's upload defaults.
     */
    #[JsonProperty('license')]
    public ?string $license;

    /**
     * @var ?bool $madeForKids Whether the video is made for kids, which YouTube asks of every upload. Needed to schedule.
     */
    #[JsonProperty('madeForKids')]
    public ?bool $madeForKids;

    /**
     * @var ?bool $notifySubscribers Whether the channel's subscribers are told about the video. True when left out.
     */
    #[JsonProperty('notifySubscribers')]
    public ?bool $notifySubscribers;

    /**
     * @var ?value-of<YouTubePrivacy> $privacy Who can watch the video. `public` when left out.
     */
    #[JsonProperty('privacy')]
    public ?string $privacy;

    /**
     * @var ?bool $publicStatsViewable Whether the video's extended statistics are public. YouTube decides when left out.
     */
    #[JsonProperty('publicStatsViewable')]
    public ?bool $publicStatsViewable;

    /**
     * @var ?string $recordingDate The day the video was recorded, as `2026-11-27`.
     */
    #[JsonProperty('recordingDate')]
    public ?string $recordingDate;

    /**
     * @var ?array<string> $tags The video's tags, without commas: 500 characters at most together, the commas between them counted, and the quotes YouTube puts around a tag with a space.
     */
    #[JsonProperty('tags'), ArrayType(['string'])]
    public ?array $tags;

    /**
     * @var ?string $thumbnailMediaId The id of an image of the workspace's library, JPEG or PNG, 8388608 bytes at most, set as the thumbnail once the video is uploaded. A channel YouTube does not allow it keeps its own, and the target is published with `thumbnailNotSet`.
     */
    #[JsonProperty('thumbnailMediaId')]
    public ?string $thumbnailMediaId;

    /**
     * @var ?string $title The video's title: 100 characters at most, without "<" or ">". Needed to schedule.
     */
    #[JsonProperty('title')]
    public ?string $title;

    /**
     * @param array{
     *   categoryId?: ?string,
     *   containsSyntheticMedia?: ?bool,
     *   defaultLanguage?: ?string,
     *   embeddable?: ?bool,
     *   license?: ?value-of<YouTubeLicense>,
     *   madeForKids?: ?bool,
     *   notifySubscribers?: ?bool,
     *   privacy?: ?value-of<YouTubePrivacy>,
     *   publicStatsViewable?: ?bool,
     *   recordingDate?: ?string,
     *   tags?: ?array<string>,
     *   thumbnailMediaId?: ?string,
     *   title?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->categoryId = $values['categoryId'] ?? null;
        $this->containsSyntheticMedia = $values['containsSyntheticMedia'] ?? null;
        $this->defaultLanguage = $values['defaultLanguage'] ?? null;
        $this->embeddable = $values['embeddable'] ?? null;
        $this->license = $values['license'] ?? null;
        $this->madeForKids = $values['madeForKids'] ?? null;
        $this->notifySubscribers = $values['notifySubscribers'] ?? null;
        $this->privacy = $values['privacy'] ?? null;
        $this->publicStatsViewable = $values['publicStatsViewable'] ?? null;
        $this->recordingDate = $values['recordingDate'] ?? null;
        $this->tags = $values['tags'] ?? null;
        $this->thumbnailMediaId = $values['thumbnailMediaId'] ?? null;
        $this->title = $values['title'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
