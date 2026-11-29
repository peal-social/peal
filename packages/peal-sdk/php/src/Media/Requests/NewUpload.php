<?php

namespace Peal\Media\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class NewUpload extends JsonSerializableType
{
    /**
     * @var ?string $altText What the file shows, for people who cannot see it: the description platforms attach to it. Trimmed, and 2,000 characters at most (AltTextTooLong). It can also be written later.
     */
    #[JsonProperty('altText')]
    public ?string $altText;

    /**
     * @var int $byteSize The file's exact size, in bytes: the signed requests take this size only. Images up to 16 MiB, videos up to 1 GiB, documents and audio up to 100 MiB (MediaTooLarge).
     */
    #[JsonProperty('byteSize')]
    public int $byteSize;

    /**
     * @var string $contentType The file's content type, one of `MediaContentType`'s (UnsupportedMediaType otherwise). The signed requests take this type only.
     */
    #[JsonProperty('contentType')]
    public string $contentType;

    /**
     * @var ?string $fileName What the file is called on the device it comes from, so members find it in the library. Peal keeps its last segment, without any folder, on one line without control characters, and cuts it at 255 characters.
     */
    #[JsonProperty('fileName')]
    public ?string $fileName;

    /**
     * @param array{
     *   byteSize: int,
     *   contentType: string,
     *   altText?: ?string,
     *   fileName?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->altText = $values['altText'] ?? null;
        $this->byteSize = $values['byteSize'];
        $this->contentType = $values['contentType'];
        $this->fileName = $values['fileName'] ?? null;
    }
}
