<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on a TikTok account. Scheduling needs `privacyLevel`; `videoCoverTimestampMs` is for a video, `photoTitle`, `autoAddMusic` and `photoCoverIndex` for photos.
 */
class TikTokOptions extends JsonSerializableType
{
    /**
     * @var ?bool $aiGenerated Labels the post as AI-generated content. False when left out.
     */
    #[JsonProperty('aiGenerated')]
    public ?bool $aiGenerated;

    /**
     * @var ?bool $autoAddMusic For a photo post: adds the music TikTok recommends. False when left out.
     */
    #[JsonProperty('autoAddMusic')]
    public ?bool $autoAddMusic;

    /**
     * @var ?bool $brandContent A paid partnership with a third party, labelled "Paid partnership". Never with `privacyLevel` `SELF_ONLY`.
     */
    #[JsonProperty('brandContent')]
    public ?bool $brandContent;

    /**
     * @var ?bool $brandOrganic Promotes the creator's own business, labelled "Promotional content".
     */
    #[JsonProperty('brandOrganic')]
    public ?bool $brandOrganic;

    /**
     * @var ?bool $commercialContent The creator says the post promotes a brand, a product or a service: `brandOrganic`, `brandContent` or both then say whose.
     */
    #[JsonProperty('commercialContent')]
    public ?bool $commercialContent;

    /**
     * @var ?bool $disableComment Turns comments off. Comments are off when left out, until the creator turns them on.
     */
    #[JsonProperty('disableComment')]
    public ?bool $disableComment;

    /**
     * @var ?bool $disableDuet Turns Duets off. Duets are off when left out, until the creator turns them on.
     */
    #[JsonProperty('disableDuet')]
    public ?bool $disableDuet;

    /**
     * @var ?bool $disableStitch Turns Stitches off. Stitches are off when left out, until the creator turns them on.
     */
    #[JsonProperty('disableStitch')]
    public ?bool $disableStitch;

    /**
     * @var ?int $photoCoverIndex For a photo post: the place of its cover among its photos, from 0. The first when left out.
     */
    #[JsonProperty('photoCoverIndex')]
    public ?int $photoCoverIndex;

    /**
     * @var ?string $photoTitle For a photo post: its title, 90 UTF-16 units at most. None when left out; the post's text is its description.
     */
    #[JsonProperty('photoTitle')]
    public ?string $photoTitle;

    /**
     * @var ?value-of<TikTokPrivacyLevel> $privacyLevel Who can see the post. Needed to schedule, with no default: the creator chooses.
     */
    #[JsonProperty('privacyLevel')]
    public ?string $privacyLevel;

    /**
     * @var ?int $videoCoverTimestampMs For a video: the frame used as its cover, in milliseconds from its start, within the video. The first frame when left out.
     */
    #[JsonProperty('videoCoverTimestampMs')]
    public ?int $videoCoverTimestampMs;

    /**
     * @param array{
     *   aiGenerated?: ?bool,
     *   autoAddMusic?: ?bool,
     *   brandContent?: ?bool,
     *   brandOrganic?: ?bool,
     *   commercialContent?: ?bool,
     *   disableComment?: ?bool,
     *   disableDuet?: ?bool,
     *   disableStitch?: ?bool,
     *   photoCoverIndex?: ?int,
     *   photoTitle?: ?string,
     *   privacyLevel?: ?value-of<TikTokPrivacyLevel>,
     *   videoCoverTimestampMs?: ?int,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->aiGenerated = $values['aiGenerated'] ?? null;
        $this->autoAddMusic = $values['autoAddMusic'] ?? null;
        $this->brandContent = $values['brandContent'] ?? null;
        $this->brandOrganic = $values['brandOrganic'] ?? null;
        $this->commercialContent = $values['commercialContent'] ?? null;
        $this->disableComment = $values['disableComment'] ?? null;
        $this->disableDuet = $values['disableDuet'] ?? null;
        $this->disableStitch = $values['disableStitch'] ?? null;
        $this->photoCoverIndex = $values['photoCoverIndex'] ?? null;
        $this->photoTitle = $values['photoTitle'] ?? null;
        $this->privacyLevel = $values['privacyLevel'] ?? null;
        $this->videoCoverTimestampMs = $values['videoCoverTimestampMs'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
