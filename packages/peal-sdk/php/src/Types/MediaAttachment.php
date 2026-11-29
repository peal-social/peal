<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An image or a video of the workspace's media library, shown with the post.
 */
class MediaAttachment extends JsonSerializableType
{
    /**
     * @var string $altText The text that describes the file to people who cannot see it, 5000 characters at most. Empty when it has none. Each platform's own limit is checked when the post is scheduled.
     */
    #[JsonProperty('altText')]
    public string $altText;

    /**
     * @var string $mediaId The id of a file of the workspace's media library, as `media.list` answers it.
     */
    #[JsonProperty('mediaId')]
    public string $mediaId;

    /**
     * @param array{
     *   altText: string,
     *   mediaId: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->altText = $values['altText'];
        $this->mediaId = $values['mediaId'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
