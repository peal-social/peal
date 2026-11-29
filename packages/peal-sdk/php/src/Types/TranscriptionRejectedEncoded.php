<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The file is no audio or video (`notAudio`), is not ready yet (`notReady`: wait until it is), or is larger than a transcript takes (`tooLarge`: at most `maxBytes`). Nothing was asked or counted.
 */
class TranscriptionRejectedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<TranscriptionRejectedEncodedTag> $tag The kind of object, always `TranscriptionRejected`.
     */
    #[JsonProperty('_tag')]
    public string $tag;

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
     * @var int $maxBytes The largest file a transcript is made of, in bytes.
     */
    #[JsonProperty('maxBytes')]
    public int $maxBytes;

    /**
     * @var value-of<TranscriptionRejectedEncodedReason> $reason `notAudio`: the file is no audio or video. `notReady`: it is not ready yet. `tooLarge`: it is larger than `maxBytes`.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<TranscriptionRejectedEncodedTag>,
     *   maxBytes: int,
     *   reason: value-of<TranscriptionRejectedEncodedReason>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->maxBytes = $values['maxBytes'];
        $this->reason = $values['reason'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
