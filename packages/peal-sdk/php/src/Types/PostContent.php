<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a post says: its first part (text, media and the text it has instead on some channels), which is all of most posts, then the parts that follow it and a poll, if any.
 */
class PostContent extends JsonSerializableType
{
    /**
     * @var ?array<PostPart> $followUps The parts after the first, in order, 24 at most: a thread or comments, depending on the platform. Left out, there are none; Peal always answers it. A post with parts is refused when it is scheduled on a platform that takes a post alone (`tooManyParts`). On Facebook Pages, Instagram, LinkedIn pages and YouTube, the one part after the first is a first comment, which the account posts under its post once it is live.
     */
    #[JsonProperty('followUps'), ArrayType([PostPart::class])]
    public ?array $followUps;

    /**
     * @var array<MediaAttachment> $media The images and videos it shows, in order, 20 at most, each file once.
     */
    #[JsonProperty('media'), ArrayType([MediaAttachment::class])]
    public array $media;

    /**
     * @var array<TextOverride> $overrides The text, and optionally the media, it has instead on some of its channels, one override per channel at most.
     */
    #[JsonProperty('overrides'), ArrayType([TextOverride::class])]
    public array $overrides;

    /**
     * @var ?Poll $poll A poll asked with the first part, on the platforms that take one. Left out or null, there is none; Peal answers it only on a post that has one.
     */
    #[JsonProperty('poll')]
    public ?Poll $poll;

    /**
     * @var string $text Its text, 65536 characters at most: plain text, with mentions and hashtags written as text. Each platform's own limit is checked when the post is scheduled.
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @param array{
     *   media: array<MediaAttachment>,
     *   overrides: array<TextOverride>,
     *   text: string,
     *   followUps?: ?array<PostPart>,
     *   poll?: ?Poll,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->followUps = $values['followUps'] ?? null;
        $this->media = $values['media'];
        $this->overrides = $values['overrides'];
        $this->poll = $values['poll'] ?? null;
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
