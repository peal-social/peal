<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A sign-in to an ad network did not come to a connection. `denied`: the person refused, or left out the permission reading needs. `expired`: the sign-in is unknown, was completed already, is older than 15 minutes or was started by someone else: start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key to encrypt the token with.
 */
class AdSignInFailedEncoded extends JsonSerializableType
{
    /**
     * @var value-of<AdSignInFailedEncodedTag> $tag The kind of object, always `AdSignInFailed`.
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
     * @var value-of<AdSignInFailedEncodedReason> $reason Why the sign-in failed. `denied`: the person refused, or left out a permission reading needs. `expired`: the sign-in is unknown, done already, older than 15 minutes or someone else's; start again. `failed`: the network refused the exchange. `notConfigured`: the server has no key to encrypt the token with.
     */
    #[JsonProperty('reason')]
    public string $reason;

    /**
     * @param array{
     *   tag: value-of<AdSignInFailedEncodedTag>,
     *   reason: value-of<AdSignInFailedEncodedReason>,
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
