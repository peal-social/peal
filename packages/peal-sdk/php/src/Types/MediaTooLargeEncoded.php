<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The file is larger than Peal stores for its kind: 16 MiB for an image, 1 GiB for a video, 100 MiB for a document or an audio file.
 */
class MediaTooLargeEncoded extends JsonSerializableType
{
    /**
     * @var ?string $code The error's stable name for programs, in snake case (`post_not_found`). It never changes once published; `_tag` names the same error for clients generated from this contract.
     */
    #[JsonProperty('code')]
    public ?string $code;

    /**
     * @var ?string $message One or two sentences in English for the person reading a log or a terminal. The wording may change, so never parse it.
     */
    #[JsonProperty('message')]
    public ?string $message;

    /**
     * @var ?string $requestId The id of the request, as its `X-Request-Id` header gives it. Quote it when asking for help.
     */
    #[JsonProperty('requestId')]
    public ?string $requestId;

    /**
     * @var int $byteSize The size declared for the file, in bytes.
     */
    #[JsonProperty('byteSize')]
    public int $byteSize;

    /**
     * @var value-of<MediaTooLargeEncodedKind> $kind The kind of file, as its content type gives it.
     */
    #[JsonProperty('kind')]
    public string $kind;

    /**
     * @var int $maxByteSize The largest file Peal stores for this kind, in bytes.
     */
    #[JsonProperty('maxByteSize')]
    public int $maxByteSize;

    /**
     * @param array{
     *   byteSize: int,
     *   kind: value-of<MediaTooLargeEncodedKind>,
     *   maxByteSize: int,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->byteSize = $values['byteSize'];
        $this->kind = $values['kind'];
        $this->maxByteSize = $values['maxByteSize'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
