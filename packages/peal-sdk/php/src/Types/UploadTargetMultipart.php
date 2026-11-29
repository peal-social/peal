<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;
use Peal\Core\Types\ArrayType;

class UploadTargetMultipart extends JsonSerializableType
{
    /**
     * @var DateTime $expiresAt Until when the parts' requests can start, in UTC (ISO 8601): six hours after the upload was created.
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var int $partSize The size of each part but the last, in bytes. The last part holds what is left.
     */
    #[JsonProperty('partSize')]
    public int $partSize;

    /**
     * @var array<UploadPart> $parts Every part of the file, in order, each with its request.
     */
    #[JsonProperty('parts'), ArrayType([UploadPart::class])]
    public array $parts;

    /**
     * @param array{
     *   expiresAt: DateTime,
     *   partSize: int,
     *   parts: array<UploadPart>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresAt = $values['expiresAt'];
        $this->partSize = $values['partSize'];
        $this->parts = $values['parts'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
