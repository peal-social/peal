<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * An image, a video or a document (a PDF, on LinkedIn) a post shows, as a reviewer sees it.
 */
class ReviewedMedia extends JsonSerializableType
{
    /**
     * @var string $altText The file's alt text. Empty when it has none; a document has none.
     */
    #[JsonProperty('altText')]
    public string $altText;

    /**
     * @var ?value-of<MediaKind> $kind What kind of file it is. Null, as `url` is, for a file that cannot be shown.
     */
    #[JsonProperty('kind')]
    public ?string $kind;

    /**
     * @var string $mediaId The id of the file in the workspace's media.
     */
    #[JsonProperty('mediaId')]
    public string $mediaId;

    /**
     * @var ?string $url An address that reads the file from the media store, for two hours. Null for a file that cannot be shown.
     */
    #[JsonProperty('url')]
    public ?string $url;

    /**
     * @param array{
     *   altText: string,
     *   mediaId: string,
     *   kind?: ?value-of<MediaKind>,
     *   url?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->altText = $values['altText'];
        $this->kind = $values['kind'] ?? null;
        $this->mediaId = $values['mediaId'];
        $this->url = $values['url'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
