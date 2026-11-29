<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * An image, a video, a document (a PDF) or an audio file of the workspace's media library.
 */
class Media extends JsonSerializableType
{
    /**
     * @var bool $aiGenerated Whether AI made the file: an image, a video or a voice-over the writing assistant made, or a slide video made of such a file. The file is stored as the provider gave it, and Peal sets no platform's AI label on its own: set it in the post's options (YouTube `containsSyntheticMedia`, TikTok `aiGenerated`, X `madeWithAi`).
     */
    #[JsonProperty('aiGenerated')]
    public bool $aiGenerated;

    /**
     * @var ?string $altText What the file shows, for people who cannot see it, or null when it has no description.
     */
    #[JsonProperty('altText')]
    public ?string $altText;

    /**
     * @var int $byteSize The file's size, in bytes.
     */
    #[JsonProperty('byteSize')]
    public int $byteSize;

    /**
     * @var ?string $codec A video's codec, or an audio file's, as ffprobe names it (`h264`, `hevc`, `mp3`). Null until the file is probed, and for images and documents.
     */
    #[JsonProperty('codec')]
    public ?string $codec;

    /**
     * @var value-of<MediaContentType> $contentType The file's content type.
     */
    #[JsonProperty('contentType')]
    public string $contentType;

    /**
     * @var DateTime $createdAt When the media was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?MediaDimensions $dimensions An image's or a video's width and height as displayed. Null until the file is probed, and for documents and audio.
     */
    #[JsonProperty('dimensions')]
    public ?MediaDimensions $dimensions;

    /**
     * @var ?int $durationMs A video's or an audio file's duration, in milliseconds. Null until the file is probed, and for images and documents.
     */
    #[JsonProperty('durationMs')]
    public ?int $durationMs;

    /**
     * @var ?string $fileName What the file was called where it came from: the name its upload gave, or the last segment of the address it was imported from. One line without control characters, 255 characters at most. Null for an image the assistant made, for an upload that gave none, and for files added before Peal kept names. Show it as text: a member wrote it.
     */
    #[JsonProperty('fileName')]
    public ?string $fileName;

    /**
     * @var string $id The media's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var value-of<MediaKind> $kind What the file is.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var ?int $pageCount How many pages a document has. Null until it is probed, when its bytes do not tell, and for other kinds.
     */
    #[JsonProperty('pageCount')]
    public ?int $pageCount;

    /**
     * @var MediaStatus $status Where the media is in its life: only `ready` media goes in posts.
     */
    #[JsonProperty('status')]
    public MediaStatus $status;

    /**
     * @var DateTime $updatedAt When the media last changed, in UTC (ISO 8601).
     */
    #[JsonProperty('updatedAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $updatedAt;

    /**
     * @var ?string $url An address the file can be read from for an hour, to show it. Ask for the media again for a fresh one. Null while the file is not stored.
     */
    #[JsonProperty('url')]
    public ?string $url;

    /**
     * @param array{
     *   aiGenerated: bool,
     *   byteSize: int,
     *   contentType: value-of<MediaContentType>,
     *   createdAt: DateTime,
     *   id: string,
     *   kind: value-of<MediaKind>,
     *   status: MediaStatus,
     *   updatedAt: DateTime,
     *   altText?: ?string,
     *   codec?: ?string,
     *   dimensions?: ?MediaDimensions,
     *   durationMs?: ?int,
     *   fileName?: ?string,
     *   pageCount?: ?int,
     *   url?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aiGenerated = $values['aiGenerated'];
        $this->altText = $values['altText'] ?? null;
        $this->byteSize = $values['byteSize'];
        $this->codec = $values['codec'] ?? null;
        $this->contentType = $values['contentType'];
        $this->createdAt = $values['createdAt'];
        $this->dimensions = $values['dimensions'] ?? null;
        $this->durationMs = $values['durationMs'] ?? null;
        $this->fileName = $values['fileName'] ?? null;
        $this->id = $values['id'];
        $this->kind = $values['kind'];
        $this->pageCount = $values['pageCount'] ?? null;
        $this->status = $values['status'];
        $this->updatedAt = $values['updatedAt'];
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
