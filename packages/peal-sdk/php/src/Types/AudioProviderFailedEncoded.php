<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The provider the workspace chose for voice-overs (`capability` `speech`) or transcripts (`transcription`) gave none, for `reason`. The request still counts toward the day's allowance, as the provider may have billed it. Nothing was kept.
 */
class AudioProviderFailedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<AudioProviderFailedEncodedTag> $tag The kind of object, always `AudioProviderFailed`.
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
     * @var value-of<AudioProviderFailedEncodedCapability> $capability `speech` for voice-overs, `transcription` for transcripts.
     */
    #[JsonProperty('capability')]
    public string $capability;

    /**
     * @var value-of<AudioFailureReason> $reason Why the provider gave nothing.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<AudioProviderFailedEncodedTag>,
     *   capability: value-of<AudioProviderFailedEncodedCapability>,
     *   reason: value-of<AudioFailureReason>,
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
        $this->capability = $values['capability'];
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
