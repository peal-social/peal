<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * One part of a file uploaded in parts, with its exact size.
 */
class UploadPart extends JsonSerializableType
{
    /**
     * @var int $byteSize The part's exact size, in bytes.
     */
    #[JsonProperty('byteSize')]
    public int $byteSize;

    /**
     * @var int $partNumber The part's number, from 1. Part n holds the file's bytes from `(n - 1) × partSize`.
     */
    #[JsonProperty('partNumber')]
    public int $partNumber;

    /**
     * @var SignedRequest $request The request that sends this part.
     */
    #[JsonProperty('request')]
    public SignedRequest $request;

    /**
     * @param array{
     *   byteSize: int,
     *   partNumber: int,
     *   request: SignedRequest,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->byteSize = $values['byteSize'];
        $this->partNumber = $values['partNumber'];
        $this->request = $values['request'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
