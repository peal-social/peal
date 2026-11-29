<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The post cannot be changed on that channel now. `reason` says why: `notPublished` (not live there), `alreadyRemoved`, `noPlatformId` (Peal has no id for it, as for a post confirmed by hand), `notSupported` (the platform's capabilities say why), `changeInProgress`, `channelUnavailable` (disconnected, turned off or to reconnect), `boostRunning` (stop the boost first) or `approvalRequired` (your posts need an approval: an approver makes the edit).
 */
class LivePostNotChangeableEncoded extends JsonSerializableType
{
    /**
     * @var value-of<LivePostNotChangeableEncodedTag> $tag The kind of object, always `LivePostNotChangeable`.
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
     * @var value-of<LivePostRefusal> $reason Why the post cannot be changed on that channel now.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<LivePostNotChangeableEncodedTag>,
     *   reason: value-of<LivePostRefusal>,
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
