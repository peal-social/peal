<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\PostContent;
use Peal\Types\ChannelOptions;
use Peal\Types\PostTiming;

class PostToValidate extends JsonSerializableType
{
    /**
     * @var ?bool $allowDuplicate True to let the same content go to a channel that already has it from another post less than 23 hours from its time. Left out or false, that is refused (DuplicatePost).
     */
    #[JsonProperty('allowDuplicate')]
    public ?bool $allowDuplicate;

    /**
     * @var array<string> $channelIds The ids of the channels it goes to, as `channels.list` answers them.
     */
    #[JsonProperty('channelIds'), ArrayType(['string'])]
    public array $channelIds;

    /**
     * @var ?array<string> $channelSets The channel sets it goes to as well, each named by its id or its name, whatever its case: their connected channels, with the options each set keeps for them where the post gives none.
     */
    #[JsonProperty('channelSets'), ArrayType(['string'])]
    public ?array $channelSets;

    /**
     * @var PostContent $content What it says.
     */
    #[JsonProperty('content')]
    public PostContent $content;

    /**
     * @var ?bool $defaultSignatures True to put each channel's default signature under its text: the workspace's under the post's text, and a platform's or a channel's own under the text that channel has instead. A signature is never added under a text that already ends with it.
     */
    #[JsonProperty('defaultSignatures')]
    public ?bool $defaultSignatures;

    /**
     * @var ?array<ChannelOptions> $options The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options.
     */
    #[JsonProperty('options'), ArrayType([ChannelOptions::class])]
    public ?array $options;

    /**
     * @var ?bool $shortenLinks As `posts.create` takes it. The check counts the text as written, which a short address never makes longer.
     */
    #[JsonProperty('shortenLinks')]
    public ?bool $shortenLinks;

    /**
     * @var ?string $signatureId The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
     */
    #[JsonProperty('signatureId')]
    public ?string $signatureId;

    /**
     * @var ?PostTiming $when When it would go out. Left out, as for a draft, neither the time nor the plan's room is checked.
     */
    #[JsonProperty('when')]
    public ?PostTiming $when;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   content: PostContent,
     *   allowDuplicate?: ?bool,
     *   channelSets?: ?array<string>,
     *   defaultSignatures?: ?bool,
     *   options?: ?array<ChannelOptions>,
     *   shortenLinks?: ?bool,
     *   signatureId?: ?string,
     *   when?: ?PostTiming,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->allowDuplicate = $values['allowDuplicate'] ?? null;
        $this->channelIds = $values['channelIds'];
        $this->channelSets = $values['channelSets'] ?? null;
        $this->content = $values['content'];
        $this->defaultSignatures = $values['defaultSignatures'] ?? null;
        $this->options = $values['options'] ?? null;
        $this->shortenLinks = $values['shortenLinks'] ?? null;
        $this->signatureId = $values['signatureId'] ?? null;
        $this->when = $values['when'] ?? null;
    }
}
