<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * The credentials are valid but do not allow this request. `reason` says why: the OAuth client was not given the scope the request takes (`missingScope`, with `scope` and `permission`: the user connects the client again and allows it), the member's role or the API key lacks a permission (`missingPermission`, with `permission`: an owner or an admin changes the role, or creates a key with it), only a person in their own session may do it (`personRequired`), the key or token belongs to another workspace (`wrongWorkspace`), the account is suspended (`suspended`), a browser sent the cookie from another site (`untrustedOrigin`), or the workspace requires two-step verification and the member's account does not have it on (`twoStepRequired`: they turn it on in the web app's account settings, and their sessions, applications and command line work again at once; API keys are never refused for it).
 */
class ForbiddenEncoded extends JsonSerializableType
{
    /**
     * @var value-of<ForbiddenEncodedTag> $tag The kind of object, always `Forbidden`.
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
     * @var ?value-of<Permission> $permission The permission the request takes, when one is missing (`missingScope`, `missingPermission`).
     */
    #[JsonProperty('permission')]
    public ?string $permission;

    /**
     * @var ?value-of<ForbiddenReason> $reason Why the credentials were refused.
     */
    #[JsonProperty('reason')]
    public ?string $reason;

    /**
     * @var ?string $scope The OAuth scope that carries `permission`, when the client lacks it (`missingScope`).
     */
    #[JsonProperty('scope')]
    public ?string $scope;

    /**
     * @param array{
     *   tag: value-of<ForbiddenEncodedTag>,
     *   code?: ?string,
     *   message?: ?string,
     *   requestId?: ?string,
     *   permission?: ?value-of<Permission>,
     *   reason?: ?value-of<ForbiddenReason>,
     *   scope?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->tag = $values['tag'];
        $this->code = $values['code'] ?? null;
        $this->message = $values['message'] ?? null;
        $this->requestId = $values['requestId'] ?? null;
        $this->permission = $values['permission'] ?? null;
        $this->reason = $values['reason'] ?? null;
        $this->scope = $values['scope'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
