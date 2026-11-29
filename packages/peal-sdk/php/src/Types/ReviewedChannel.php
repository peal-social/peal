<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A post on one of its channels, as the channel will receive it.
 */
class ReviewedChannel extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var array<ReviewedPart> $followUps The parts that follow the post on the channel, in order, as the channel will receive them. An approval covers them. Empty for a post of one part.
     */
    #[JsonProperty('followUps'), ArrayType([ReviewedPart::class])]
    public array $followUps;

    /**
     * @var ?string $handle The account's name on its platform. Null once the channel was disconnected.
     */
    #[JsonProperty('handle')]
    public ?string $handle;

    /**
     * @var ?array<ReviewedMedia> $media The files the post shows on this channel in place of its own `media`, in order. An approval covers them. Left out where the channel shows the post's files.
     */
    #[JsonProperty('media'), ArrayType([ReviewedMedia::class])]
    public ?array $media;

    /**
     * @var ?TargetOptions $options What the post has on this channel that only its platform takes, such as a Pin's link and board, or a video's title and privacy. An approval covers them. Null where the platform takes none.
     */
    #[JsonProperty('options')]
    public ?TargetOptions $options;

    /**
     * @var ?value-of<Platform> $platform The channel's platform. Null once the channel was disconnected.
     */
    #[JsonProperty('platform')]
    public ?string $platform;

    /**
     * @var string $text The post's text on this channel, as it will go out.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   channelId: string,
     *   followUps: array<ReviewedPart>,
     *   text: string,
     *   handle?: ?string,
     *   media?: ?array<ReviewedMedia>,
     *   options?: ?TargetOptions,
     *   platform?: ?value-of<Platform>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->followUps = $values['followUps'];
        $this->handle = $values['handle'] ?? null;
        $this->media = $values['media'] ?? null;
        $this->options = $values['options'] ?? null;
        $this->platform = $values['platform'] ?? null;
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
