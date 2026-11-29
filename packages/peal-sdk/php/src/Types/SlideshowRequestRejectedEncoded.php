<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The slide video cannot be composed as asked: a slide's image is not a ready image of the workspace's library (`imageNotFound`) or not a JPEG or a PNG (`imageNotSupported`), the voice-over is not a ready audio file whose length is known (`voiceoverNotFound`), the slides would last longer than a slide video may (`tooLong`), or, fitted to the voice-over, each slide would last more (`voiceoverTooLong`) or less (`voiceoverTooShort`) than a slide may. For an edit: it is not a Shotstack Edit Peal sends (`editInvalid`), a library file it names is not a ready file of the workspace (`mediaNotFound`) or not of a kind its asset takes (`mediaNotSupported`), it lasts too long (`editTooLong`), it has too many tracks or clips (`editTooLarge`), or it asks for an output Peal does not render (`outputNotSupported`). Nothing was asked or counted.
 */
class SlideshowRequestRejectedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<SlideshowRequestRejectedEncodedTag> $tag The kind of object, always `SlideshowRequestRejected`.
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
     * @var value-of<SlideshowRejection> $reason Why it cannot be composed.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<SlideshowRequestRejectedEncodedTag>,
     *   reason: value-of<SlideshowRejection>,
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
