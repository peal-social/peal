<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A value cannot be kept; `field` names it. A name is empty, too long or holds control characters; a logo is not an HTTPS URL on the default port; an accent colour is not `#RRGGBB`, or has less than 3:1 contrast against white or against `#FAFAF9`; a return origin is not an origin (scheme, host and port: HTTPS, or HTTP on this machine alone), or there are more than a partner registers; a partner key was asked for a permission only people hold. Nothing was saved.
 */
class PartnerDetailsInvalidEncoded extends JsonSerializableType
{
    /**
     * @var value-of<PartnerDetailsInvalidEncodedTag> $tag The kind of object, always `PartnerDetailsInvalid`.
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
     * @var value-of<PartnerDetailField> $field The field whose value cannot be kept.
     */
    #[JsonProperty('field')]
    public string $field;

    /**
     * @param array{
     *   tag: value-of<PartnerDetailsInvalidEncodedTag>,
     *   field: value-of<PartnerDetailField>,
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
        $this->field = $values['field'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
