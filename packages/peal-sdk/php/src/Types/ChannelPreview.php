<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a post would be on one of its channels: its first part as the channel receives it, counted as the platform counts it, the parts after it, and what the platform or the account would refuse.
 */
class ChannelPreview extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var LimitedCount $hashtags How many hashtags it holds.
     */
    #[JsonProperty('hashtags')]
    public LimitedCount $hashtags;

    /**
     * @var LimitedCount $links How many different links it holds.
     */
    #[JsonProperty('links')]
    public LimitedCount $links;

    /**
     * @var LimitedCount $media How many images and videos the channel receives with it.
     */
    #[JsonProperty('media')]
    public LimitedCount $media;

    /**
     * @var LimitedCount $mentions How many mentions it holds.
     */
    #[JsonProperty('mentions')]
    public LimitedCount $mentions;

    /**
     * @var array<PartPreview> $parts The parts after the first, in order; none for a post alone. They are previewed whether or not the platform takes parts: where it takes none, `violations` holds `tooManyParts`.
     */
    #[JsonProperty('parts'), ArrayType([PartPreview::class])]
    public array $parts;

    /**
     * @var value-of<Platform> $platform The channel's platform.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var string $text The text the channel receives for the first part: its override there, or the post's own, signatures included.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @var array<TextCount> $textCounts Its length against each of the platform's limits, one per limit: Bluesky counts graphemes and bytes. None where the format the options choose sends no text.
     */
    #[JsonProperty('textCounts'), ArrayType([TextCount::class])]
    public array $textCounts;

    /**
     * @var ?bool $textNotSent True when the post has text for the channel and its format (a story) goes out without it: a note, not a violation. Left out otherwise.
     */
    #[JsonProperty('textNotSent')]
    public ?bool $textNotSent;

    /**
     * @var array<ContentViolation> $violations Everything the platform, or the account, would refuse on this channel; a violation of a later part names it by `part`.
     */
    #[JsonProperty('violations'), ArrayType([ContentViolation::class])]
    public array $violations;

    /**
     * @param array{
     *   channelId: string,
     *   hashtags: LimitedCount,
     *   links: LimitedCount,
     *   media: LimitedCount,
     *   mentions: LimitedCount,
     *   parts: array<PartPreview>,
     *   platform: value-of<Platform>,
     *   text: string,
     *   textCounts: array<TextCount>,
     *   violations: array<ContentViolation>,
     *   textNotSent?: ?bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->hashtags = $values['hashtags'];
        $this->links = $values['links'];
        $this->media = $values['media'];
        $this->mentions = $values['mentions'];
        $this->parts = $values['parts'];
        $this->platform = $values['platform'];
        $this->text = $values['text'];
        $this->textCounts = $values['textCounts'];
        $this->textNotSent = $values['textNotSent'] ?? null;
        $this->violations = $values['violations'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
