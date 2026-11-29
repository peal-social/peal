<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A post on one of its channels, called a target: its status there, its parts, and how it went.
 */
class PostTarget extends JsonSerializableType
{
    /**
     * @var string $channelId The channel's id, as `channels.list` answers it.
     */
    #[JsonProperty('channelId')]
    public string $channelId;

    /**
     * @var ?bool $dropped True when someone took the channel off the post before it went out (`posts.removeTarget`): the target is `cancelled`, and the post goes out on its other channels. Left out otherwise.
     */
    #[JsonProperty('dropped')]
    public ?bool $dropped;

    /**
     * @var ?DateTime $editedAt When Peal last replaced the text of one of its parts on the platform, at someone's request (`posts.editTarget`), in UTC (ISO 8601). Null until then.
     */
    #[JsonProperty('editedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $editedAt;

    /**
     * @var ?value-of<FailureReason> $failureReason Why it failed. Null unless its status is `failed`.
     */
    #[JsonProperty('failureReason')]
    public ?string $failureReason;

    /**
     * @var string $id The target's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?bool $keptPrivate True when it went live private on the platform, although asked to show it to more people (YouTube). Left out otherwise.
     */
    #[JsonProperty('keptPrivate')]
    public ?bool $keptPrivate;

    /**
     * @var ?TargetOptions $options What the post says that only the channel's platform knows, such as a YouTube title. Null on platforms that take none, or while a draft has none yet.
     */
    #[JsonProperty('options')]
    public ?TargetOptions $options;

    /**
     * @var TargetParts $parts Its parts on the channel, and those that are live.
     */
    #[JsonProperty('parts')]
    public TargetParts $parts;

    /**
     * @var ?bool $partsLeftOut True when a member published it without the parts that did not go out after its first, such as a first comment (`posts.leaveOutRest`): it is the parts in `parts.live`. Left out otherwise.
     */
    #[JsonProperty('partsLeftOut')]
    public ?bool $partsLeftOut;

    /**
     * @var ?string $permalink Its address on the platform, its first part's, once the target is published. Null when neither the platform nor the member who confirmed it gave one.
     */
    #[JsonProperty('permalink')]
    public ?string $permalink;

    /**
     * @var ?DateTime $publishedAt When it went live, in UTC (ISO 8601). Null until it has.
     */
    #[JsonProperty('publishedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $publishedAt;

    /**
     * @var ?DateTime $removedAt When Peal deleted every part of it from the platform, at someone's request (`posts.unpublishTarget`), in UTC (ISO 8601). The target stays `published`, as it did go out, and keeps its permalink as a record. Null while it is there.
     */
    #[JsonProperty('removedAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $removedAt;

    /**
     * @var int $round How many times it was sent: 1, and one more for each repost.
     */
    #[JsonProperty('round')]
    public int $round;

    /**
     * @var value-of<PostTargetStatus> $status Where the post is on this channel.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @var ?bool $thumbnailNotSet True when it went live without the thumbnail its options named, because the channel may not set custom thumbnails or the platform refused the image (YouTube). Left out otherwise.
     */
    #[JsonProperty('thumbnailNotSet')]
    public ?bool $thumbnailNotSet;

    /**
     * @var ?value-of<UnconfirmedReason> $unconfirmedReason Why Peal cannot tell whether it went out. Null unless its status is `unconfirmed`.
     */
    #[JsonProperty('unconfirmedReason')]
    public ?string $unconfirmedReason;

    /**
     * @param array{
     *   channelId: string,
     *   id: string,
     *   parts: TargetParts,
     *   round: int,
     *   status: value-of<PostTargetStatus>,
     *   dropped?: ?bool,
     *   editedAt?: ?DateTime,
     *   failureReason?: ?value-of<FailureReason>,
     *   keptPrivate?: ?bool,
     *   options?: ?TargetOptions,
     *   partsLeftOut?: ?bool,
     *   permalink?: ?string,
     *   publishedAt?: ?DateTime,
     *   removedAt?: ?DateTime,
     *   thumbnailNotSet?: ?bool,
     *   unconfirmedReason?: ?value-of<UnconfirmedReason>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->channelId = $values['channelId'];
        $this->dropped = $values['dropped'] ?? null;
        $this->editedAt = $values['editedAt'] ?? null;
        $this->failureReason = $values['failureReason'] ?? null;
        $this->id = $values['id'];
        $this->keptPrivate = $values['keptPrivate'] ?? null;
        $this->options = $values['options'] ?? null;
        $this->parts = $values['parts'];
        $this->partsLeftOut = $values['partsLeftOut'] ?? null;
        $this->permalink = $values['permalink'] ?? null;
        $this->publishedAt = $values['publishedAt'] ?? null;
        $this->removedAt = $values['removedAt'] ?? null;
        $this->round = $values['round'];
        $this->status = $values['status'];
        $this->thumbnailNotSet = $values['thumbnailNotSet'] ?? null;
        $this->unconfirmedReason = $values['unconfirmedReason'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
