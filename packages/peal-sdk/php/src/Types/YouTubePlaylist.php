<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A playlist of a YouTube channel.
 */
class YouTubePlaylist extends JsonSerializableType
{
    /**
     * @var string $id The playlist's id on YouTube.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var ?string $privacy Who can see the playlist, as YouTube says: public, unlisted or private. Null when YouTube does not say.
     */
    #[JsonProperty('privacy')]
    public ?string $privacy;

    /**
     * @var string $title The playlist's title.
     */
    #[JsonProperty('title')]
    public string $title;

    /**
     * @param array{
     *   id: string,
     *   title: string,
     *   privacy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->id = $values['id'];
        $this->privacy = $values['privacy'] ?? null;
        $this->title = $values['title'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
