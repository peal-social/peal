<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The provider chosen for videos does not make this aspect (`aspectNotOffered`), does not take this length or takes none (`durationNotOffered`), or takes no first frame (`imageNotOffered`); or `imageMediaId` names no ready image of the workspace's library (`imageNotFound`). What each provider takes is `peal-contract/ai-providers`' `video`. Nothing was asked or counted.
 */
class VideoRequestRejectedEncoded extends JsonSerializableType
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
     * @var value-of<VideoRequestRejectedEncodedReason> $reason `aspectNotOffered`: the provider does not make this aspect. `durationNotOffered`: it does not take this length, or takes none. `imageNotOffered`: it takes no first frame. `imageNotFound`: `imageMediaId` names no ready image of the workspace's library.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   reason: value-of<VideoRequestRejectedEncodedReason>,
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
