<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A draft as a member writes it: what it says, the channels it is for so far, and the options it has on some of them. Its text, media and options are checked against each platform's rules when it is scheduled.
 */
class PostDraft extends JsonSerializableType
{
    /**
     * @var array<string> $channelIds The ids of the channels it is for so far, as `channels.list` answers them. May be empty.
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
     * @var ?array<ChannelOptions> $options The options it has on some of its channels, whose platform takes them, once per channel. A channel it gives none on takes the channel's default options. Left out, none: an update replaces them all.
     */
    #[JsonProperty('options'), ArrayType([ChannelOptions::class])]
    public ?array $options;

    /**
     * @var ?bool $shortenLinks True to send its links shortened, where the server has short links (`links.status`): each link written with http:// or https:// and longer than a short address goes out as one, per channel. The text kept stays as written; Pinterest, Instagram and TikTok get links as written, as does a link to a channel's own platform, and an edit of a live post sends the text as written. False sends them as written. Left out, a new draft takes the workspace's default (`byDefault`) when it is made, and keeps it; an update keeps the draft's own.
     */
    #[JsonProperty('shortenLinks')]
    public ?bool $shortenLinks;

    /**
     * @var ?string $signatureId The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
     */
    #[JsonProperty('signatureId')]
    public ?string $signatureId;

    /**
     * @var ?array<string> $tagIds The ids of the workspace's tags to file it under, 10 at most, each once. Left out, a new draft has none and an update keeps those the draft has.
     */
    #[JsonProperty('tagIds'), ArrayType(['string'])]
    public ?array $tagIds;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   content: PostContent,
     *   channelSets?: ?array<string>,
     *   defaultSignatures?: ?bool,
     *   options?: ?array<ChannelOptions>,
     *   shortenLinks?: ?bool,
     *   signatureId?: ?string,
     *   tagIds?: ?array<string>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelIds = $values['channelIds'];
        $this->channelSets = $values['channelSets'] ?? null;
        $this->content = $values['content'];
        $this->defaultSignatures = $values['defaultSignatures'] ?? null;
        $this->options = $values['options'] ?? null;
        $this->shortenLinks = $values['shortenLinks'] ?? null;
        $this->signatureId = $values['signatureId'] ?? null;
        $this->tagIds = $values['tagIds'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
