<?php

namespace Peal\Posts\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;
use Peal\Types\PostContent;
use Peal\Types\ChannelOptions;
use Peal\Types\PostTiming;

class NewPost extends JsonSerializableType
{
    /**
     * @var ?string $wait How many seconds to wait for the outcome before answering, from 0 to 60. Left out, it answers at once.
     */
    public ?string $wait;

    /**
     * @var ?string $idempotencyKey Any text of your choosing, 1 to 255 characters, such as a UUID, that makes the request safe to send again: within 24 hours, the same key with the same body answers what the first request made.
     */
    public ?string $idempotencyKey;

    /**
     * @var ?bool $allowDuplicate True to let the same content go to a channel that already has it from another post less than 23 hours from its time. Left out or false, that is refused (DuplicatePost).
     */
    #[JsonProperty('allowDuplicate')]
    public ?bool $allowDuplicate;

    /**
     * @var array<string> $channelIds The ids of the channels it goes to, as `channels.list` answers them. One at least, unless `channelSets` names some, or `when` adds it to a queue, whose channels it then goes to.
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
     * @var ?bool $shortenLinks True to send its links shortened, where the server has short links (`links.status`): each link written with http:// or https:// and longer than a short address goes out as one, per channel. The text kept stays as written; Pinterest, Instagram and TikTok get links as written, as does a link to a channel's own platform, and an edit of a live post sends the text as written. False sends them as written. Left out, the post takes the workspace's default (`byDefault`) when it is made, and keeps it.
     */
    #[JsonProperty('shortenLinks')]
    public ?bool $shortenLinks;

    /**
     * @var ?string $signatureId The id of a signature of the workspace to put under its text on every channel, as `posts.signatures.list` answers it.
     */
    #[JsonProperty('signatureId')]
    public ?string $signatureId;

    /**
     * @var ?array<string> $tagIds The ids of the workspace's tags to file it under, 10 at most, each once. Left out, none.
     */
    #[JsonProperty('tagIds'), ArrayType(['string'])]
    public ?array $tagIds;

    /**
     * @var PostTiming $when When it goes out.
     */
    #[JsonProperty('when')]
    public PostTiming $when;

    /**
     * @param array{
     *   channelIds: array<string>,
     *   content: PostContent,
     *   when: PostTiming,
     *   wait?: ?string,
     *   idempotencyKey?: ?string,
     *   allowDuplicate?: ?bool,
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
        $this->wait = $values['wait'] ?? null;
        $this->idempotencyKey = $values['idempotencyKey'] ?? null;
        $this->allowDuplicate = $values['allowDuplicate'] ?? null;
        $this->channelIds = $values['channelIds'];
        $this->channelSets = $values['channelSets'] ?? null;
        $this->content = $values['content'];
        $this->defaultSignatures = $values['defaultSignatures'] ?? null;
        $this->options = $values['options'] ?? null;
        $this->shortenLinks = $values['shortenLinks'] ?? null;
        $this->signatureId = $values['signatureId'] ?? null;
        $this->tagIds = $values['tagIds'] ?? null;
        $this->when = $values['when'];
    }
}
