<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a part of a post has on one of its channels instead of its own: its text there and, when `media` is given, the files it shows there. Each channel is checked on the media it receives.
 */
class TextOverride extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it. The post must go to it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?array<MediaAttachment> $media The images and videos the part shows on this channel instead of its own, in order, 20 at most, each file once. An empty list shows none there. Left out, the channel shows the part's own media, and Peal answers it only on an override that gives some.
     */
    #[JsonProperty('media'), ArrayType([MediaAttachment::class])]
    public ?array $media;

    /**
     * @var string $text The text the part has on this channel, 65536 characters at most, never empty. To give a channel media alone, send the post's text here: it then stays the channel's text when the post's text changes.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   channelId: string,
     *   text: string,
     *   media?: ?array<MediaAttachment>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->media = $values['media'] ?? null;
        $this->text = $values['text'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
