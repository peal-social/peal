<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * How a post goes out on an Instagram account: its caption is the post's text. Scheduling needs none of them; `format` `story` makes it a story, sent without the post's text and taking none of the other options; `shareToFeed`, `coverMediaId`, `thumbOffsetMs`, `audioName` and `trialReel` are for a post of one video (a reel), and each of `collaborators` receives an invitation.
 */
class InstagramOptions extends JsonSerializableType
{
    /**
     * @var ?string $audioName For a reel: the name of its audio, on one line, 100 characters at most. Instagram lets it be renamed once.
     */
    #[JsonProperty('audioName')]
    public ?string $audioName;

    /**
     * @var ?array<string> $collaborators The usernames of other accounts invited to co-author the post, 3 at most. Each receives an invitation, so set it only for accounts the user named.
     */
    #[JsonProperty('collaborators'), ArrayType(['string'])]
    public ?array $collaborators;

    /**
     * @var ?string $coverMediaId For a reel: the id of a JPEG of the workspace's library, 8388608 bytes at most, as its cover. It wins over `thumbOffsetMs`.
     */
    #[JsonProperty('coverMediaId')]
    public ?string $coverMediaId;

    /**
     * @var ?value-of<InstagramFormat> $format `story`: one image or video, shown for 24 hours, sent without the post's text. A feed post when left out or `feed`.
     */
    #[JsonProperty('format')]
    public ?string $format;

    /**
     * @var ?bool $shareToFeed For a reel: shows it in the feed too, besides the Reels tab. Instagram decides when left out.
     */
    #[JsonProperty('shareToFeed')]
    public ?bool $shareToFeed;

    /**
     * @var ?int $thumbOffsetMs For a reel: the frame used as its cover, in milliseconds from its start. The first frame when left out.
     */
    #[JsonProperty('thumbOffsetMs')]
    public ?int $thumbOffsetMs;

    /**
     * @var ?value-of<InstagramTrialReel> $trialReel Makes the reel a trial reel, shared with non-followers first, and says how it graduates.
     */
    #[JsonProperty('trialReel')]
    public ?string $trialReel;

    /**
     * @param array{
     *   audioName?: ?string,
     *   collaborators?: ?array<string>,
     *   coverMediaId?: ?string,
     *   format?: ?value-of<InstagramFormat>,
     *   shareToFeed?: ?bool,
     *   thumbOffsetMs?: ?int,
     *   trialReel?: ?value-of<InstagramTrialReel>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->audioName = $values['audioName'] ?? null;
        $this->collaborators = $values['collaborators'] ?? null;
        $this->coverMediaId = $values['coverMediaId'] ?? null;
        $this->format = $values['format'] ?? null;
        $this->shareToFeed = $values['shareToFeed'] ?? null;
        $this->thumbOffsetMs = $values['thumbOffsetMs'] ?? null;
        $this->trialReel = $values['trialReel'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
