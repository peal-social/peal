<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The pending media, and how to send its file.
 */
class PreparedUpload extends JsonSerializableType
{
    /**
     * @var Media $media The new media, `pending` until its upload is completed.
     */
    #[JsonProperty('media')]
    public Media $media;

    /**
     * @var UploadTarget $upload How to send the file, and until when.
     */
    #[JsonProperty('upload')]
    public UploadTarget $upload;

    /**
     * @param array{
     *   media: Media,
     *   upload: UploadTarget,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->media = $values['media'];
        $this->upload = $values['upload'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
