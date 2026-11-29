<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * What a post on a platform may hold, as far as Peal checks it before the post goes out. The platform may refuse more.
 */
class PlatformCapabilities extends JsonSerializableType
{
    /**
     * @var PlatformCapabilitiesAnalytics $analytics What Peal reads of the posts and the account there.
     */
    #[JsonProperty('analytics')]
    public PlatformCapabilitiesAnalytics $analytics;

    /**
     * @var ?FollowUpCapabilities $followUps The parts a post may have there after its first. Null when the platform, or this server, takes a post alone: a post with more parts is refused there when it is scheduled (`tooManyParts`).
     */
    #[JsonProperty('followUps')]
    public ?FollowUpCapabilities $followUps;

    /**
     * @var LivePostCapabilities $livePost What Peal can do to a post once it is live there.
     */
    #[JsonProperty('livePost')]
    public LivePostCapabilities $livePost;

    /**
     * @var array<LookupDescription> $lookups What the platform tells about an account, for the options that refer to it. Run one with `channels.lookups.run`.
     */
    #[JsonProperty('lookups'), ArrayType([LookupDescription::class])]
    public array $lookups;

    /**
     * @var MediaCapabilities $media What a feed post takes of images and videos there.
     */
    #[JsonProperty('media')]
    public MediaCapabilities $media;

    /**
     * @var PlatformCapabilitiesOptions $options The fields of a draft's `options` on a channel of this platform, and the rules between them. Both empty where the platform takes no options.
     */
    #[JsonProperty('options')]
    public PlatformCapabilitiesOptions $options;

    /**
     * @var value-of<Platform> $platform The platform described.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var ?PollCapabilities $poll The poll a post may ask there with its first part. Left out where Peal sends no poll: a post asking one is refused there (`pollNotSupported`).
     */
    #[JsonProperty('poll')]
    public ?PollCapabilities $poll;

    /**
     * @var ?array<PostFormatCapabilities> $postFormats The kinds of post whose rules differ from a feed post's there (an Instagram story, a Facebook story or reel), each chosen by the options' `format`. Left out where the platform has none.
     */
    #[JsonProperty('postFormats'), ArrayType([PostFormatCapabilities::class])]
    public ?array $postFormats;

    /**
     * @var TextCapabilities $text What the platform takes of a post's text.
     */
    #[JsonProperty('text')]
    public TextCapabilities $text;

    /**
     * @var int $version The version of this description, 1 today. It goes up when a field changes meaning or leaves; fields, platforms, lookups and restrictions are added under the same version, so skip what you do not know.
     */
    #[JsonProperty('version')]
    public int $version;

    /**
     * @param array{
     *   analytics: PlatformCapabilitiesAnalytics,
     *   livePost: LivePostCapabilities,
     *   lookups: array<LookupDescription>,
     *   media: MediaCapabilities,
     *   options: PlatformCapabilitiesOptions,
     *   platform: value-of<Platform>,
     *   text: TextCapabilities,
     *   version: int,
     *   followUps?: ?FollowUpCapabilities,
     *   poll?: ?PollCapabilities,
     *   postFormats?: ?array<PostFormatCapabilities>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->analytics = $values['analytics'];
        $this->followUps = $values['followUps'] ?? null;
        $this->livePost = $values['livePost'];
        $this->lookups = $values['lookups'];
        $this->media = $values['media'];
        $this->options = $values['options'];
        $this->platform = $values['platform'];
        $this->poll = $values['poll'] ?? null;
        $this->postFormats = $values['postFormats'] ?? null;
        $this->text = $values['text'];
        $this->version = $values['version'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
