<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A TikTok channel's creator, as the composer shows them.
 */
class TikTokAccount extends JsonSerializableType
{
    /**
     * @var TikTokAccountPosting $posting Whether the creator can post now: `ready` with their settings, or `blocked` with the reason.
     */
    #[JsonProperty('posting')]
    public TikTokAccountPosting $posting;

    /**
     * @var bool $takesPhotos Whether this server can post photos to TikTok, which TikTok takes only from an address verified for the server's app.
     */
    #[JsonProperty('takesPhotos')]
    public bool $takesPhotos;

    /**
     * @param array{
     *   posting: TikTokAccountPosting,
     *   takesPhotos: bool,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->posting = $values['posting'];
        $this->takesPhotos = $values['takesPhotos'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
