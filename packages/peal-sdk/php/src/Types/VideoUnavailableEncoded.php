<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The workspace makes no video: no provider and model are chosen for videos (`notSet`: `PUT .../assistant/models/video`), or the chosen provider's key can no longer be read (`keyUnreadable`: connect the provider again with its key). Nothing was asked or counted.
 */
class VideoUnavailableEncoded extends JsonSerializableType
{
    /**
     * @var value-of<VideoUnavailableEncodedTag> $tag The kind of object, always `VideoUnavailable`.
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
     * @var value-of<VideoUnavailableEncodedReason> $reason `notSet`: no provider and model are chosen for videos. `keyUnreadable`: the chosen provider's key can no longer be read; connect the provider again with its key.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<VideoUnavailableEncodedTag>,
     *   reason: value-of<VideoUnavailableEncodedReason>,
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
